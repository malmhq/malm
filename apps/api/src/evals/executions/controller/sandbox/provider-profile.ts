import { chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import type { Database } from '../../../../database/connection.ts';
import { modelRouteForAgent } from '@malm/eval-contracts';
import type { EvalAgent, ProviderModelSecret } from '@malm/eval-contracts';
import type { SandboxSelection } from '@malm/contracts';
import {
  loadSecretCipher,
  readCredentialsPayload,
  secretKeyUnavailable,
} from '../../../../secrets/encryption.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { scopeControllerConnections } from '../credential-gates.ts';
import { modelSecretNameRowsSchema, sandboxSecretRowsSchema } from './provider-profile.schema.ts';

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

/** The model host and auth header the provider proxy needs; the key itself stays with Malm. */
const modelRouteSecret = (agents: readonly EvalAgent[], name: string): ProviderModelSecret => {
  const hosts = new Set(
    agents.map((agent) => {
      const { provider } = modelRouteForAgent(agent);
      return provider === 'anthropic' ? 'api.anthropic.com|x-api-key' : provider;
    }),
  );
  if (hosts.size !== 1) {
    throw new ControllerOperationError(
      'SANDBOX_FEATURE_UNSUPPORTED',
      'One provider run needs one model host; split this evaluation by model provider or choose a supported sandbox.',
    );
  }
  const [route] = hosts;
  if (!route) {
    throw unsupported('unknown');
  }
  if (route !== 'api.anthropic.com|x-api-key') {
    throw new ControllerOperationError(
      'SANDBOX_FEATURE_UNSUPPORTED',
      `The ${route} model proxy is not wired for provider sandboxes yet; use a Claude model or a Kubernetes sandbox.`,
    );
  }
  return { name, host: 'api.anthropic.com', header: 'x-api-key' };
};

/**
 * The organization's model secret name and route. A provider's proxy adds the value,
 * so a run without one fails before any sandbox starts.
 */
export const readProviderModelSecret = async (
  pool: Database,
  orgId: string,
  agents: readonly EvalAgent[],
): Promise<ProviderModelSecret> => {
  const rows = await pool.transaction(async (client) => {
    await scopeControllerConnections(client, orgId);
    const result = await client.execute(
      sql`SELECT name FROM malm.secrets
        WHERE org_id=${orgId}::uuid AND "use"='model' AND status='active'`,
    );
    return modelSecretNameRowsSchema.parse(result.rows);
  });
  const [row] = rows;
  if (!row || rows.length > 1) {
    throw new ControllerOperationError(
      'SANDBOX_MODEL_SECRET_MISSING',
      rows.length > 1
        ? 'This organization has several active model secrets; keep one so the provider proxy knows which key to add.'
        : 'A provider run needs the organization’s model secret so the provider’s proxy can add the key; add one with malm secrets add --use model.',
    );
  }
  return modelRouteSecret(agents, row.name);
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

/** The root-only key file the sealed helper reads; never a value in a stored record. */
export const writeProviderKeyFile = async (root: string, value: string) => {
  if (!value) {
    return undefined;
  }
  const directory = join(root, 'control');
  await mkdir(directory, { mode: 0o700, recursive: true });
  const path = join(directory, 'provider-key');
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
