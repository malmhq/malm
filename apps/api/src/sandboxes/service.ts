import { and, eq, sql } from 'drizzle-orm';
import {
  ApiError,
  sandboxProviderNames,
  type SandboxProviderInfo,
  sandboxSettingsSchema,
  dockerSandboxProvider,
  isLocalSandbox,
  isSandboxProvider,
  sandboxProfile,
  type SandboxProvider,
  sandboxProviderList,
  sandboxProvidersWhere,
  type SandboxSelect,
  type SandboxSelection,
  type SandboxSettings,
} from '@malm/contracts';
import type { Database, Transaction } from '../database/connection.ts';
import { sandboxSelections } from '../evals/database/tables/sandbox-selections.ts';
import { secrets } from '../evals/database/tables/secrets.ts';
import {
  readCredentialsPayload,
  secretKeyUnavailable,
  type SecretCipher,
} from '../secrets/encryption.ts';
import { secretNotFound } from '../secrets/oauth-errors.ts';
import { keyRejected } from './key-rejected.ts';
import { invalidVariables, missingVariables, secretHolders } from './holders.ts';

/**
 * The organization's saved sandbox, as stored. It is `docker` when nothing is stored. The provider
 * may be one this version no longer offers, and the secret may have been disabled since it was
 * chosen; a caller that uses either must check.
 */
export const readSavedSandbox = async (db: Transaction | Database, orgId: string) => {
  const [row] = await db
    .select({ provider: sandboxSelections.provider, secret: secrets.name })
    .from(sandboxSelections)
    .leftJoin(secrets, and(eq(secrets.id, sandboxSelections.secret_id), eq(secrets.org_id, orgId)))
    .where(eq(sandboxSelections.org_id, orgId));
  const provider = row?.provider ?? dockerSandboxProvider;
  return { provider, secret: isLocalSandbox(provider) ? null : (row?.secret ?? null) };
};

/** The organization's sandbox; throws the refusal when the saved provider is no longer offered. */
export const readSandboxSelection = async (
  db: Transaction | Database,
  orgId: string,
): Promise<SandboxSelection> => {
  const saved = await readSavedSandbox(db, orgId);
  if (!isSandboxProvider(saved.provider)) {
    throw new ApiError({ status: 409, ...sandboxBlocker(saved.provider, []) });
  }
  return { provider: saved.provider, secret: saved.secret };
};

/**
 * This organization's active sandbox secrets, decrypted here for their variable names only. A row
 * that cannot be read holds nothing, so one bad row never fails the listing.
 */
const sandboxSecretTexts = async (
  db: Transaction | Database,
  orgId: string,
  cipher: SecretCipher,
) =>
  (
    await db
      .select({
        name: secrets.name,
        org_id: secrets.org_id,
        id: secrets.id,
        revision: secrets.revision,
        key_id: secrets.key_id,
        encrypted_token: secrets.encrypted_token,
      })
      .from(secrets)
      .where(
        and(eq(secrets.org_id, orgId), eq(secrets.use, 'sandbox'), eq(secrets.status, 'active')),
      )
      .orderBy(secrets.name)
  ).map((row) => {
    try {
      return { name: row.name, text: readCredentialsPayload(cipher, row).value };
    } catch (error) {
      const undecryptable = error instanceof ApiError && error.code === 'SECRET_KEY_UNAVAILABLE';
      return { name: row.name, text: undefined, undecryptable };
    }
  });

/** Everything `malm sandboxes list` shows, and the result of choosing a sandbox. */
export const sandboxSettings = async (
  db: Transaction | Database,
  orgId: string,
  cipher: SecretCipher | undefined,
): Promise<SandboxSettings> => {
  const selection = await readSavedSandbox(db, orgId);
  const candidates = cipher ? await sandboxSecretTexts(db, orgId, cipher) : [];
  // A secret records no provider, so one that cannot be decrypted may be any unready provider's.
  const keyUnavailable = !cipher || candidates.some(({ undecryptable }) => undecryptable);
  const providers = sandboxProviderNames.map((provider): SandboxProviderInfo => {
    const profile = sandboxProfile(provider);
    const { credentials } = profile;
    const [holder] = secretHolders(profile, candidates, selection);
    const ready = credentials.length === 0 || holder !== undefined;
    return {
      name: provider,
      options: profile.options,
      keepsKeyOut: profile.keepsKeyOut,
      capsLifetime: profile.capsLifetime,
      canFindAndDelete: profile.canFindAndDelete,
      runLive: profile.runLive,
      credentials: credentials.map((credential) => ({
        ...credential,
        shape: credential.shape?.source ?? null,
        required: true,
      })),
      ready,
      secret: holder?.name ?? null,
      blocker: ready
        ? null
        : keyUnavailable
          ? 'server_key_unavailable'
          : candidates.length === 0
            ? 'secret_missing'
            : 'variables_missing',
    };
  });
  const rejected = await keyRejected(db, orgId);
  return sandboxSettingsSchema.parse({ selection, providers, rejected });
};

/**
 * The one refusal for a provider this server does not offer: a saved name this version no longer
 * knows, or a provider the operator refused.
 */
const sandboxBlocker = (provider: string, refused: readonly SandboxProvider[]) => ({
  code: 'SANDBOX_PROVIDER_REFUSED' as const,
  message: isSandboxProvider(provider)
    ? `This server does not offer the ${provider} sandbox.`
    : `The saved sandbox ${provider} is no longer supported.`,
  hint: `Run malm sandboxes use <${sandboxProviderNames.filter((name) => !refused.includes(name)).join('|')}>.`,
  fix: { command: 'malm sandboxes list', actor: 'agent' as const },
});

/**
 * The refusal as the error a selection throws and the blocker a preview or submission reports.
 * `undefined` when the provider is offered.
 */
export const refusedSandboxBlocker = (provider: string, refused: readonly SandboxProvider[]) =>
  !isSandboxProvider(provider) || refused.includes(provider)
    ? sandboxBlocker(provider, refused)
    : undefined;

/** Throw the refusal when this server does not offer the organization's effective provider. */
export const requireOfferedSandbox = async (
  db: Transaction | Database,
  { orgId, refused }: { orgId: string; refused: readonly SandboxProvider[] },
) => {
  const blocker = refusedSandboxBlocker((await readSavedSandbox(db, orgId)).provider, refused);
  if (blocker) {
    throw new ApiError({ status: 409, ...blocker });
  }
};

const requireProvider = (provider: string) => {
  if (!isSandboxProvider(provider)) {
    throw new ApiError({
      status: 400,
      code: 'SANDBOX_PROVIDER_UNKNOWN',
      message: `Malm offers only the ${sandboxProviderList()} sandboxes, not ${provider}.`,
      hint: `Run malm sandboxes use ${dockerSandboxProvider} or malm sandboxes use <${sandboxProvidersWhere((profile) => !profile.local).join('|')}> --secret <name>.`,
    });
  }
  return provider;
};

/** Fail unless the stored secret holds every variable the provider's profile names. */
const requireHeldVariables = (
  { provider, name }: { provider: SandboxProvider; name: string },
  cipher: SecretCipher | undefined,
  row: Parameters<typeof readCredentialsPayload>[1],
) => {
  if (!cipher) {
    throw new ApiError({
      status: 503,
      code: 'SECRET_UNAVAILABLE',
      message:
        'Customer secrets are not configured. Ask the operator to mount the protected encryption key file.',
    });
  }
  const profile = sandboxProfile(provider);
  const { value } = readCredentialsPayload(cipher, row);
  const missing = missingVariables(profile, value);
  if (missing.length > 0) {
    throw new ApiError({
      status: 409,
      code: 'SANDBOX_SECRET_VARIABLE_MISSING',
      message: `Secret ${name} lacks ${missing.join(', ')}, which the ${provider} sandbox needs.`,
      hint: `Run malm secrets replace ${name} --secret-stdin, sending ${missing.length === 1 && profile.credentials.length === 1 ? 'the value' : `a JSON object with ${missing.join(', ')}`}.`,
    });
  }
  const invalid = invalidVariables(profile, value);
  if (invalid.length > 0) {
    throw new ApiError({
      status: 409,
      code: 'SANDBOX_SECRET_VALUE_INVALID',
      message: `Secret ${name} cannot be used for the ${provider} sandbox: ${invalid.join('; ')}.`,
      hint: `Run malm secrets replace ${name} --secret-stdin with a valid value.`,
    });
  }
};

/** The name of the one ready sandbox secret for a provider; refuses when there are none or several. */
const onlyReadySecretName = async (
  db: Transaction,
  {
    orgId,
    provider,
    cipher,
  }: { orgId: string; provider: SandboxProvider; cipher: SecretCipher | undefined },
) => {
  const candidates = cipher ? await sandboxSecretTexts(db, orgId, cipher) : [];
  const saved = await readSavedSandbox(db, orgId);
  const ready = secretHolders(sandboxProfile(provider), candidates, saved);
  if (ready.length === 1 && ready[0]) {
    return ready[0].name;
  }
  if (ready.length === 0 && candidates.some(({ undecryptable }) => undecryptable)) {
    throw secretKeyUnavailable();
  }
  throw new ApiError({
    status: 409,
    code: 'SANDBOX_SECRET_REQUIRED',
    message: `${provider} needs the name of its sandbox secret.`,
    hint:
      ready.length > 1
        ? `Several sandbox secrets are ready (${ready.map((holder) => holder.name).join(', ')}); run malm sandboxes use ${provider} --secret <name> with one of them.`
        : `Add one with malm secrets add <name> --use sandbox, then run malm sandboxes use ${provider} --secret <name>.`,
  });
};

/** The id of the active `sandbox` secret a hosted provider needs, or none for a local sandbox. */
const sandboxSecret = async (
  db: Transaction,
  {
    orgId,
    provider,
    name: chosen,
    cipher,
  }: {
    orgId: string;
    provider: SandboxProvider;
    name: string | undefined;
    cipher: SecretCipher | undefined;
  },
) => {
  if (isLocalSandbox(provider)) {
    if (chosen !== undefined) {
      throw new ApiError({
        status: 400,
        code: 'SANDBOX_SECRET_UNEXPECTED',
        message: `${provider} is a local sandbox choice and takes no secret.`,
        hint: 'Run malm sandboxes use docker without --secret.',
      });
    }
    return null;
  }
  const name = chosen ?? (await onlyReadySecretName(db, { orgId, provider, cipher }));
  const [row] = await db
    .select({
      id: secrets.id,
      use: secrets.use,
      status: secrets.status,
      org_id: secrets.org_id,
      revision: secrets.revision,
      key_id: secrets.key_id,
      encrypted_token: secrets.encrypted_token,
    })
    .from(secrets)
    .where(and(eq(secrets.org_id, orgId), eq(secrets.name, name)))
    // A disabled secret keeps the name for its history; a later live one wins.
    .orderBy(sql`(case when ${secrets.status} = 'active' then 0 else 1 end)`)
    .limit(1);
  if (!row) {
    throw secretNotFound(`No secret named ${name} exists in this organization.`, {
      hint: 'Run malm secrets list to check the names in this organization.',
    });
  }
  if (row.use !== 'sandbox') {
    throw new ApiError({
      status: 409,
      code: 'SANDBOX_SECRET_USE_INVALID',
      message: `Secret ${name} has use ${row.use}; a provider sandbox needs a sandbox secret.`,
      hint: `Add one with malm secrets add <name> --use sandbox, then run malm sandboxes use ${provider} --secret <name>.`,
    });
  }
  if (row.status !== 'active') {
    throw new ApiError({
      status: 409,
      code: 'SANDBOX_SECRET_DISABLED',
      message: `Secret ${name} is disabled.`,
      hint: 'Add a new sandbox secret and choose it with malm sandboxes use.',
    });
  }
  requireHeldVariables({ provider, name }, cipher, row);
  return row.id;
};

/** Store the organization's choice and return the settings the caller shows. */
export const selectSandbox = async (
  db: Transaction,
  {
    orgId,
    input,
    cipher,
    refused,
  }: {
    orgId: string;
    input: SandboxSelect;
    cipher: SecretCipher | undefined;
    refused: readonly SandboxProvider[];
  },
): Promise<SandboxSettings> => {
  const provider = requireProvider(input.provider);
  const blocker = refusedSandboxBlocker(provider, refused);
  if (blocker) {
    throw new ApiError({ status: 409, ...blocker });
  }
  const secretId = await sandboxSecret(db, { orgId, provider, name: input.secret, cipher });
  await db
    .insert(sandboxSelections)
    .values({ org_id: orgId, provider, secret_id: secretId })
    .onConflictDoUpdate({
      target: sandboxSelections.org_id,
      set: { provider, secret_id: secretId, updated_at: new Date() },
    });
  return sandboxSettings(db, orgId, cipher);
};
