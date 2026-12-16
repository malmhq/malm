import { createHash } from 'node:crypto';
import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Database } from '../../../../database/connection.ts';
import { sandboxHeaderProxy, sandboxProviderKeyEnv } from '@malm/contracts';
import type { SandboxSelection } from '@malm/contracts';
import {
  loadSecretCipher,
  readCredentialsPayload,
  secretKeyUnavailable,
} from '../../../../secrets/encryption.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { scopeControllerSecrets } from '../credential-gates.ts';
import { sandboxSecretRowsSchema } from './provider-profile.schema.ts';

/** What Malm knows about one Harbor sandbox provider, in the only place that knows it. */
export type SandboxProviderProfile = {
  /** The Harbor environment name the job config selects. */
  environment: string;
  /** The environment variable the provider SDK reads its key from, if it needs one. */
  keyEnv: string | null;
  /**
   * The shape of this provider's keys. No two shapes may overlap: a secret does not record its
   * provider, so this is what keeps one provider's key from being sent to another.
   */
  keyShape: RegExp | null;
  /** Whether the provider's proxy can add the model key, so an API key stays outside the sandbox. */
  headerProxy: boolean;
  /** The longest secret name the provider's proxy rule accepts. */
  secretNameMax: number;
};

/** SlashInfra documents `si_key_<client id>.<secret>`; its older keys start with `si_` alone. */
const slashinfraKeyShape = /^si_[^.]+\..+$/su;

const profiles: Record<string, SandboxProviderProfile> = {
  e2b: {
    environment: 'e2b',
    keyEnv: sandboxProviderKeyEnv.e2b,
    // E2B publishes no key format, so only a SlashInfra key is refused.
    keyShape: new RegExp(`^(?!${slashinfraKeyShape.source}).`, 'su'),
    headerProxy: sandboxHeaderProxy.e2b,
    secretNameMax: 64,
  },
  slashinfra: {
    environment: 'slashinfra',
    keyEnv: sandboxProviderKeyEnv.slashinfra,
    keyShape: slashinfraKeyShape,
    headerProxy: sandboxHeaderProxy.slashinfra,
    secretNameMax: 32,
  },
  docker: {
    environment: 'docker',
    keyEnv: sandboxProviderKeyEnv.docker,
    keyShape: null,
    headerProxy: sandboxHeaderProxy.docker,
    secretNameMax: 64,
  },
};

const unsupported = (provider: string) =>
  new ControllerOperationError(
    'SANDBOX_FEATURE_UNSUPPORTED',
    `Malm offers only the docker, e2b and slashinfra sandboxes, not ${provider}.`,
  );

export const sandboxProviderProfile = (provider: string): SandboxProviderProfile => {
  const profile = profiles[provider];
  if (!profile) {
    throw unsupported(provider);
  }
  return profile;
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
    .slice(0, Math.min(40, sandboxProviderProfile(provider).secretNameMax - NAME_PREFIX.length));

const modelKeyRejected = (message: string, cause?: unknown) =>
  new ControllerOperationError('SANDBOX_PROVIDER_KEY_REJECTED', message, { cause });

/** The stored key without surrounding whitespace, refused unless it has its provider's shape. */
const checkedProviderKey = (provider: string, secret: string, stored?: string) => {
  // The Python helpers strip the key they read, so check and send on that same value.
  const value = stored?.trim();
  if (!value) {
    throw modelKeyRejected(
      `The ${provider} sandbox secret ${secret} holds no key; replace it before retrying.`,
    );
  }
  if (!sandboxProviderProfile(provider).keyShape?.test(value)) {
    throw modelKeyRejected(
      `The sandbox secret ${secret} does not hold a ${provider} key, so Malm did not send it there; store a ${provider} key under that name.`,
    );
  }
  return value;
};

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
    throw modelKeyRejected(
      `The ${selection.provider} sandbox secret ${selection.secret} is missing, disabled or not a sandbox secret; add it with malm secrets add --use sandbox.`,
    );
  }
  const cipher = await loadSecretCipher(config.SECRET_KEYS_FILE);
  if (!cipher) {
    throw secretKeyUnavailable();
  }
  const stored = readCredentialsPayload(cipher, row).value;
  return checkedProviderKey(selection.provider, selection.secret, stored);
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
