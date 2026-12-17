import { and, eq, sql } from 'drizzle-orm';
import {
  ApiError,
  credentialAcceptsValue,
  readSandboxSecretText,
  sandboxProviderNames,
  type SandboxProfile,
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
import { readCredentialsPayload, type SecretCipher } from '../secrets/encryption.ts';
import { secretNotFound } from '../secrets/oauth-errors.ts';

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

/** The one variable a plain value holds: a single-credential provider's, if the value has its shape. */
const plainVariable = (profile: SandboxProfile, plain: string | undefined): string[] => {
  const [only, ...more] = profile.credentials;
  const holds =
    plain && only && more.length === 0 && credentialAcceptsValue(profile.name, only, plain);
  return holds ? [only.name] : [];
};

/** The variable names a stored sandbox secret holds. */
const heldVariables = (profile: SandboxProfile, text: string | undefined): string[] => {
  const stored = readSandboxSecretText(text ?? '');
  return stored && 'variables' in stored
    ? Object.keys(stored.variables)
    : plainVariable(profile, stored?.plain);
};

/** The credential variables of `profile` that the stored secret text lacks. */
export const missingVariables = (profile: SandboxProfile, text: string | undefined) => {
  const held = heldVariables(profile, text);
  return profile.credentials.filter(({ name }) => !held.includes(name)).map(({ name }) => name);
};

/**
 * This organization's active sandbox secrets, decrypted here for their variable names only. A row
 * that cannot be decrypted holds nothing, so one bad row never fails the listing.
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
    } catch {
      return { name: row.name, text: undefined };
    }
  });

/**
 * The stored secret a provider would use. The selected secret wins, so the answer matches what a
 * trial would use. A provider that names no credentials takes no secret. A stored secret does not
 * record its provider, so a plain value without a key shape belongs only to the selected provider.
 */
export const secretHolder = (
  profile: SandboxProfile,
  candidates: { name: string; text: string | undefined }[],
  selection: { provider: string; secret: string | null },
) => {
  const isSelected = (name: string) =>
    selection.provider === profile.name && name === selection.secret;
  const unclaimedPlain = (text: string | undefined) => {
    const stored = readSandboxSecretText(text ?? '');
    return stored !== null && !('variables' in stored) && !profile.credentials[0]?.shape;
  };
  return profile.credentials.length === 0
    ? undefined
    : candidates
        .filter(
          ({ name, text }) =>
            missingVariables(profile, text).length === 0 &&
            (isSelected(name) || !unclaimedPlain(text)),
        )
        .sort((a, b) => Number(isSelected(b.name)) - Number(isSelected(a.name)))[0];
};

/** Everything `malm sandboxes list` shows, and the result of choosing a sandbox. */
export const sandboxSettings = async (
  db: Transaction | Database,
  orgId: string,
  cipher: SecretCipher | undefined,
): Promise<SandboxSettings> => {
  const selection = await readSavedSandbox(db, orgId);
  const candidates = cipher ? await sandboxSecretTexts(db, orgId, cipher) : [];
  const providers = sandboxProviderNames.map((provider): SandboxProviderInfo => {
    const profile = sandboxProfile(provider);
    const { credentials } = profile;
    const holder = secretHolder(profile, candidates, selection);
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
        : !cipher
          ? 'server_key_unavailable'
          : candidates.length === 0
            ? 'secret_missing'
            : 'variables_missing',
    };
  });
  return sandboxSettingsSchema.parse({ selection, providers });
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
  const missing = missingVariables(profile, readCredentialsPayload(cipher, row).value);
  if (missing.length > 0) {
    throw new ApiError({
      status: 409,
      code: 'SANDBOX_SECRET_VARIABLE_MISSING',
      message: `Secret ${name} lacks ${missing.join(', ')}, which the ${provider} sandbox needs.`,
      hint: `Run malm secrets replace ${name} --secret-stdin, sending ${missing.length === 1 && profile.credentials.length === 1 ? 'the value' : `a JSON object with ${missing.join(', ')}`}.`,
    });
  }
};

/** The id of the active `sandbox` secret a hosted provider needs, or none for a local sandbox. */
const sandboxSecret = async (
  db: Transaction,
  {
    orgId,
    provider,
    name,
    cipher,
  }: {
    orgId: string;
    provider: SandboxProvider;
    name: string | undefined;
    cipher: SecretCipher | undefined;
  },
) => {
  if (isLocalSandbox(provider)) {
    if (name !== undefined) {
      throw new ApiError({
        status: 400,
        code: 'SANDBOX_SECRET_UNEXPECTED',
        message: `${provider} is a local sandbox choice and takes no secret.`,
        hint: 'Run malm sandboxes use docker without --secret.',
      });
    }
    return null;
  }
  if (name === undefined) {
    throw new ApiError({
      status: 409,
      code: 'SANDBOX_SECRET_REQUIRED',
      message: `${provider} needs the name of its sandbox secret.`,
      hint: `Add one with malm secrets add <name> --use sandbox, then run malm sandboxes use ${provider} --secret <name>.`,
    });
  }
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
