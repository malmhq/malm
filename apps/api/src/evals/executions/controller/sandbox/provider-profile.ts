import { createHash } from 'node:crypto';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import type { EvalConfig } from '@malm/eval-contracts';
import type { Database } from '../../../../database/connection.ts';
import {
  isSandboxProvider,
  readSandboxSecretText,
  sandboxProfile,
  credentialProblem,
  sandboxProviderList,
  type SandboxProfile,
  type SandboxSelection,
} from '@malm/contracts';
import {
  loadSecretCipher,
  readCredentialsPayload,
  secretKeyUnavailable,
} from '../../../../secrets/encryption.ts';
import { dockerSandboxBlocker } from '../../../../sandboxes/admission-blocker.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { scopeControllerSecrets } from '../credential-gates.ts';
import { sandboxSecretRowsSchema } from './provider-profile.schema.ts';
import { sandboxProviderKeyRejected } from './provider-errors.ts';

const unsupported = (provider: string) =>
  new ControllerOperationError(
    'SANDBOX_FEATURE_UNSUPPORTED',
    `Malm offers only the ${sandboxProviderList()} sandboxes, not ${provider}.`,
  );

/**
 * Submit checks the provider chosen then; the organization can change it before launch. Call
 * this with the provider a sandbox is about to be created on.
 */
export const requireDockerCapableProvider = (
  provider: string,
  { environment }: Pick<EvalConfig, 'environment'>,
) => {
  const blocker = environment?.docker ? dockerSandboxBlocker(provider) : undefined;
  if (blocker) {
    throw new ControllerOperationError('SANDBOX_FEATURE_UNSUPPORTED', blocker.message);
  }
};

export const sandboxProviderProfile = (provider: string): SandboxProfile => {
  if (!isSandboxProvider(provider)) {
    throw unsupported(provider);
  }
  return sandboxProfile(provider);
};

/**
 * The provider-side name for one organization's model key. It is opaque and
 * stable per organization, sandbox provider and model secret, so two model
 * providers never overwrite each other's key in the same project. Harbor's
 * `model_secret` setting caps the name at 64 characters, and a provider may cap it
 * lower; the hash fills what its limit leaves after the prefix (E2B keeps 40).
 */
const NAME_PREFIX = 'malm-model-';
export const providerModelSecretName = (orgId: string, provider: string, modelSecret: string) =>
  NAME_PREFIX +
  createHash('sha256')
    .update(JSON.stringify([orgId, provider, modelSecret]))
    .digest('hex')
    .slice(
      0,
      Math.min(40, sandboxProviderProfile(provider).options.secretNameMax - NAME_PREFIX.length),
    );

/** The stored text as variables by name; a plain value is the sole variable of a one-credential provider. */
const storedVariables = (provider: string, text: string | undefined): Record<string, string> => {
  const [only, ...more] = sandboxProviderProfile(provider).credentials;
  const stored = readSandboxSecretText(text ?? '');
  if (stored && 'variables' in stored) {
    return stored.variables;
  }
  return stored?.plain && only && more.length === 0 ? { [only.name]: stored.plain } : {};
};

/**
 * The variables a provider's profile names, taken from the stored text and checked one by one.
 * A plain value is how 0.4.4 stored the one key of a single-credential provider.
 */
const checkedCredentials = (provider: string, secret: string, text: string | undefined) => {
  const { credentials } = sandboxProviderProfile(provider);
  const variables = storedVariables(provider, text);
  const sent =
    credentials.length === 1
      ? 'the value'
      : `{${credentials.map((credential) => `"${credential.name}":"…"`).join(',')}}`;
  const fix = `malm secrets replace ${secret} --secret-stdin, sending ${sent}`;
  return Object.fromEntries(
    credentials.map((credential) => {
      // The Python helpers send each value as stored, so check and send on the trimmed one.
      const value = variables[credential.name]?.trim() ?? '';
      const problem = credentialProblem(provider, credential, value);
      if (problem !== undefined) {
        throw sandboxProviderKeyRejected(
          `The ${provider} sandbox secret ${secret} is invalid (${problem}); replace it with ${fix} before retrying.`,
        );
      }
      return [credential.name, value];
    }),
  );
};

/**
 * The provider variables the controller passes to Harbor's environment: the active `sandbox`
 * secret the organization chose, one entry per variable its profile names. They are decrypted
 * here and never written to evidence.
 */
export const readSandboxCredentials = async ({
  config,
  pool,
  orgId,
  selection,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  orgId: string;
  selection: SandboxSelection;
}): Promise<Record<string, string>> => {
  if (sandboxProviderProfile(selection.provider).credentials.length === 0) {
    return {};
  }
  if (!selection.secret) {
    throw sandboxProviderKeyRejected(
      `The ${selection.provider} sandbox needs a sandbox secret; choose one with malm sandboxes use.`,
    );
  }
  const rows = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, orgId);
    const result = await client.execute(
      sql`SELECT org_id,id,revision,key_id,encrypted_token FROM malm.secrets
        WHERE org_id=${orgId}::uuid AND name=${selection.secret}
        AND "use"='sandbox' AND status='active' LIMIT 1`,
    );
    return sandboxSecretRowsSchema.parse(result.rows);
  });
  const [row] = rows;
  if (!row) {
    throw sandboxProviderKeyRejected(
      `The ${selection.provider} sandbox secret ${selection.secret} is missing, disabled or not a sandbox secret; run malm sandboxes connect ${selection.provider} --wait.`,
    );
  }
  const cipher = await loadSecretCipher(config.SECRET_KEYS_FILE);
  if (!cipher) {
    throw secretKeyUnavailable();
  }
  const stored = readCredentialsPayload(cipher, row).value;
  return checkedCredentials(selection.provider, selection.secret, stored);
};

/**
 * A stored key path normalized against the controller's own state directory. A record
 * that names anything else is malformed, so it is refused before any read or delete.
 */
export const controllerProviderKeyFile = (
  config: ExecutionControllerConfig,
  path: string,
): string => {
  const root = resolve(config.CONTROLLER_STATE_DIRECTORY);
  const full = resolve(path);
  const local = relative(root, full);
  if (!isAbsolute(path) || isAbsolute(local) || local === '' || local.startsWith('..')) {
    throw new ControllerOperationError(
      'SANDBOX_RECORD_INVALID',
      'A provider key file must live inside the controller state directory; retain the sandbox and inspect the record.',
    );
  }
  return full;
};

/** The root-only key file's path, recorded before the value exists so no orphan key remains. */
export const providerKeyPath = (root: string) => join(root, 'control', 'provider-key');

/** The root-only key file the sealed helper reads, a JSON object of variables; never a value in a stored record. */
export const writeProviderKeyFile = async (root: string, credentials: Record<string, string>) => {
  const directory = join(root, 'control');
  await mkdir(directory, { mode: 0o700, recursive: true });
  const path = providerKeyPath(root);
  await writeFile(path, JSON.stringify(credentials), { mode: 0o600 });
  await chmod(path, 0o600);
  return path;
};

export const removeProviderKeyFile = async (
  config: ExecutionControllerConfig,
  path: string | undefined,
) => {
  if (path) {
    await rm(controllerProviderKeyFile(config, path), { force: true });
  }
};
