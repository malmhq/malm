import { and, eq, sql } from 'drizzle-orm';
import {
  ApiError,
  sandboxProviderNames,
  sandboxProviderSchema,
  sandboxSettingsSchema,
  dockerSandboxProvider,
  localSandboxProviders,
  isSandboxProvider,
  type SandboxSelect,
  type SandboxSelection,
  type SandboxSettings,
} from '@malm/contracts';
import type { Database, Transaction } from '../database/connection.ts';
import { sandboxSelections } from '../evals/database/tables/sandbox-selections.ts';
import { secrets } from '../evals/database/tables/secrets.ts';
import { secretNotFound } from '../secrets/oauth-errors.ts';

const isLocalSandbox = (provider: string) =>
  localSandboxProviders.some((local) => local === provider);

/**
 * The organization's sandbox. It is `docker` when nothing is stored. The secret is its name and
 * may have been disabled since it was chosen; a caller that uses it must check.
 */
export const readSandboxSelection = async (
  db: Transaction | Database,
  orgId: string,
): Promise<SandboxSelection> => {
  const [row] = await db
    .select({ provider: sandboxSelections.provider, secret: secrets.name })
    .from(sandboxSelections)
    .leftJoin(secrets, and(eq(secrets.id, sandboxSelections.secret_id), eq(secrets.org_id, orgId)))
    .where(eq(sandboxSelections.org_id, orgId));
  const provider = row ? sandboxProviderSchema.parse(row.provider) : dockerSandboxProvider;
  return {
    provider,
    secret: isLocalSandbox(provider) ? null : (row?.secret ?? null),
  };
};

/** Everything `malm sandboxes list` shows, and the result of choosing a sandbox. */
export const sandboxSettings = async (
  db: Transaction | Database,
  orgId: string,
): Promise<SandboxSettings> =>
  sandboxSettingsSchema.parse({
    selection: await readSandboxSelection(db, orgId),
    providers: [...sandboxProviderNames],
  });

const requireProvider = (provider: string) => {
  if (!isSandboxProvider(provider)) {
    throw new ApiError({
      status: 400,
      code: 'SANDBOX_PROVIDER_UNKNOWN',
      message: `Malm offers only the docker, e2b and slashinfra sandboxes, not ${provider}.`,
      hint: 'Run malm sandboxes use docker or malm sandboxes use <e2b|slashinfra> --secret <name>.',
    });
  }
  return provider;
};

/** The id of the active `sandbox` secret a hosted provider needs, or none for a local sandbox. */
const sandboxSecret = async (
  db: Transaction,
  { orgId, provider, name }: { orgId: string; provider: string; name: string | undefined },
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
    .select({ id: secrets.id, use: secrets.use, status: secrets.status })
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
  return row.id;
};

/** Store the organization's choice and return the settings the caller shows. */
export const selectSandbox = async (
  db: Transaction,
  orgId: string,
  input: SandboxSelect,
): Promise<SandboxSettings> => {
  const provider = requireProvider(input.provider);
  const secretId = await sandboxSecret(db, { orgId, provider, name: input.secret });
  await db
    .insert(sandboxSelections)
    .values({ org_id: orgId, provider, secret_id: secretId })
    .onConflictDoUpdate({
      target: sandboxSelections.org_id,
      set: { provider, secret_id: secretId, updated_at: new Date() },
    });
  return sandboxSettings(db, orgId);
};
