import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Database } from '../../../../database/connection.ts';
import type { SandboxSelection } from '@malm/contracts';
import {
  loadSecretCipher,
  readCredentialsPayload,
  secretKeyUnavailable,
} from '../../../../secrets/encryption.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { scopeControllerConnections } from '../credential-gates.ts';
import { sandboxSecretRowsSchema } from './provider-profile.schema.ts';

/** What Malm knows about one Harbor sandbox provider, in the only place that knows it. */
export type SandboxProviderProfile = {
  /** The Harbor environment name the job config selects. */
  environment: string;
  /** The environment variable the provider SDK reads its key from, if it needs one. */
  keyEnv: string | null;
  /**
   * `secret` means the provider's proxy adds the model key and the sandbox holds a
   * placeholder; `delivered` means the key enters the sandbox and Malm warns first.
   */
  modelKey: 'secret' | 'delivered';
};

const profiles: Record<string, SandboxProviderProfile> = {
  e2b: { environment: 'e2b', keyEnv: 'E2B_API_KEY', modelKey: 'secret' },
  docker: { environment: 'docker', keyEnv: null, modelKey: 'delivered' },
};

const unsupported = (provider: string) =>
  new ControllerOperationError(
    'SANDBOX_FEATURE_UNSUPPORTED',
    `The ${provider} sandbox provider is not wired into this Malm release yet.`,
  );

export const sandboxProviderProfile = (provider: string): SandboxProviderProfile => {
  const profile = profiles[provider];
  if (!profile) {
    throw unsupported(provider);
  }
  return profile;
};

const modelKeyRejected = (message: string, cause?: unknown) =>
  new ControllerOperationError('SANDBOX_PROVIDER_KEY_REJECTED', message, { cause });

/**
 * The provider key the controller passes to Harbor's environment: the active `sandbox`
 * secret the organization chose. It is decrypted here and never written to evidence.
 */
export const readSandboxProviderKey = async ({
  config,
  pool,
  orgId,
  selection,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  orgId: string;
  selection: SandboxSelection;
}): Promise<string> => {
  const profile = sandboxProviderProfile(selection.provider);
  if (profile.keyEnv === null) {
    return '';
  }
  if (!selection.secret) {
    throw modelKeyRejected(
      `The ${selection.provider} sandbox needs a sandbox secret; choose one with malm sandboxes use.`,
    );
  }
  const rows = await pool.transaction(async (client) => {
    await scopeControllerConnections(client, orgId);
    const result = await client.execute(
      sql`SELECT org_id,id,revision,key_id,encrypted_token FROM malm.secrets
        WHERE org_id=${orgId}::uuid AND name=${selection.secret}
        AND "use"='sandbox' AND status='active' LIMIT 1`,
    );
    return sandboxSecretRowsSchema.parse(result.rows);
  });
  const [row] = rows;
  if (!row) {
    throw modelKeyRejected(
      `The ${selection.provider} sandbox secret ${selection.secret} is missing, disabled or not a sandbox secret; add it with malm secrets add --use sandbox.`,
    );
  }
  const cipher = await loadSecretCipher(config.CONNECTION_KEYS_FILE);
  if (!cipher) {
    throw secretKeyUnavailable();
  }
  const value = readCredentialsPayload(cipher, row).value;
  if (!value) {
    throw modelKeyRejected(
      `The ${selection.provider} sandbox secret ${selection.secret} holds no key; replace it before retrying.`,
    );
  }
  return value;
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

/** The root-only key file the sealed helper reads; never a value in a stored record. */
export const writeProviderKeyFile = async (root: string, value: string) => {
  const directory = join(root, 'control');
  await mkdir(directory, { mode: 0o700, recursive: true });
  const path = providerKeyPath(root);
  await writeFile(path, value, { mode: 0o600 });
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
