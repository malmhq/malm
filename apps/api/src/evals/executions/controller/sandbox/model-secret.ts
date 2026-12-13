import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { SQLWrapper } from 'drizzle-orm';
import { parseJson } from '@malm/contracts';
import {
  loadSecretCipher,
  readCredentialsPayload,
  secretKeyUnavailable,
} from '../../../../secrets/encryption.ts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerChildEnvironment } from '../control.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { modelSecretRowSchema, providerSecretAnswerSchema } from './model-secret.schema.ts';
import type { ProviderSecretAnswer } from './model-secret.schema.ts';

/**
 * The provider's own SDK stores the model key; Malm only names it in the proxy rule.
 * The controller runs this beside Harbor with the sandbox secret's key in E2B_API_KEY.
 */
const HELPER = 'dist/eval-runtime/execution/harbor/harbor-model-secret.py';
const SECRET_ID_METADATA = 'malm_secret_id';
const SECRET_REVISION_METADATA = 'malm_secret_revision';

/** The controller database, narrowed to the one read this module makes. */
export type ModelSecretStore = {
  transaction: <T>(
    work: (client: { execute: (query: SQLWrapper) => Promise<{ rows: unknown[] }> }) => Promise<T>,
  ) => Promise<T>;
};

export type ProviderSecretRunner = (request: object) => Promise<unknown>;

/** The model secret as Malm stores it: one value, replaced in place at a new revision. */
export type ModelSecretRecord = { id: string; revision: number; value: string };

/**
 * The provider-side name for one organization's model key. It is opaque and
 * stable per organization, sandbox provider and model provider, so two model
 * providers never overwrite each other's key in the same project. Harbor's
 * `model_secret` setting caps the name at 64 characters; 51 stays inside it.
 */
export const providerModelSecretName = (orgId: string, provider: string, modelSecret: string) =>
  'malm-model-' +
  createHash('sha256')
    .update(JSON.stringify([orgId, provider, modelSecret]))
    .digest('hex')
    .slice(0, 40);

const rejectedKey = (message: string) =>
  new ControllerOperationError('SANDBOX_PROVIDER_KEY_REJECTED', message);

const missingModelSecret = (modelSecret: string) =>
  new ControllerOperationError(
    'SANDBOX_MODEL_SECRET_MISSING',
    `A provider run needs the organization’s model secret so the provider’s proxy can add the key; add it with malm secrets add ${modelSecret} --use model --from-env <VAR>.`,
  );

const unsupportedProvider = (provider: string) =>
  new ControllerOperationError(
    'SANDBOX_FEATURE_UNSUPPORTED',
    `The ${provider} sandbox has no provider secret store to hold the model key in this Malm release; use e2b, or a sandbox that delivers the key with its warning.`,
  );

const unreadableAnswer = () =>
  new ControllerOperationError(
    'SANDBOX_PROVIDER_UNREACHABLE',
    'The sandbox provider returned an unreadable answer; retry the execution.',
  );

const requireProvider = (provider: string) => {
  if (provider !== 'e2b') {
    throw unsupportedProvider(provider);
  }
};

const requireProviderKey = (provider: string, providerKey: string) => {
  if (!providerKey) {
    throw rejectedKey(
      `The ${provider} sandbox secret holds no key; replace it with malm secrets replace <name> --from-env <VAR> before retrying.`,
    );
  }
};

const metadataFor = (record: ModelSecretRecord) => ({
  [SECRET_ID_METADATA]: record.id,
  [SECRET_REVISION_METADATA]: String(record.revision),
});

const requireRead = (answer: ProviderSecretAnswer) => {
  if (answer.action !== 'get') {
    throw unreadableAnswer();
  }
  return answer;
};

const requireWrite = (answer: ProviderSecretAnswer) => {
  if (answer.action !== 'write') {
    throw unreadableAnswer();
  }
  return answer;
};

const alreadyStored = (
  answer: Extract<ProviderSecretAnswer, { action: 'get' }>,
  metadata: Record<string, string>,
) => {
  const stored = answer.metadata ?? {};
  return (
    answer.found &&
    stored[SECRET_ID_METADATA] === metadata[SECRET_ID_METADATA] &&
    stored[SECRET_REVISION_METADATA] === metadata[SECRET_REVISION_METADATA]
  );
};

/** The model key must be stored once per model secret revision, then only referenced. */
export const ensureProviderSecret = async ({
  provider,
  orgId,
  modelSecret,
  record,
  providerKey,
  run,
}: {
  provider: string;
  orgId: string;
  modelSecret: string;
  record: ModelSecretRecord;
  /** The organization's active `sandbox` secret value; the caller reads it from the selection. */
  providerKey: string;
  run: ProviderSecretRunner;
}): Promise<string> => {
  requireProvider(provider);
  requireProviderKey(provider, providerKey);
  const name = providerModelSecretName(orgId, provider, modelSecret);
  const metadata = metadataFor(record);
  const current = requireRead(providerSecretAnswerSchema.parse(await run({ action: 'get', name })));
  if (alreadyStored(current, metadata)) {
    return name;
  }
  requireWrite(
    providerSecretAnswerSchema.parse(
      await run({
        action: current.found ? 'update' : 'create',
        name,
        value: record.value,
        metadata,
      }),
    ),
  );
  return name;
};

const helperFailure = (code: number | string | null, stderr: string) => {
  if (stderr.includes('SANDBOX_PROVIDER_KEY_REJECTED')) {
    return rejectedKey(
      'The sandbox provider rejected the organization’s sandbox key; replace it before retrying.',
    );
  }
  if (code === 4) {
    return new ControllerOperationError(
      'SANDBOX_FEATURE_UNSUPPORTED',
      'This controller runtime cannot store the model key with the provider; reinstall the controller image before retrying.',
    );
  }
  return new ControllerOperationError(
    'SANDBOX_PROVIDER_UNREACHABLE',
    'The sandbox provider did not store the model key ' +
      (code === null ? 'in time' : 'with a usable response') +
      '; retry the execution.',
  );
};

/** Run the sealed helper beside the controller runtime; the key crosses on stdin only. */
const runProviderSecret = ({
  config,
  providerKey,
  request,
  signal,
}: {
  config: ExecutionControllerConfig;
  providerKey: string;
  request: object;
  signal?: AbortSignal;
}) =>
  new Promise<unknown>((resolve, reject) => {
    signal?.throwIfAborted();
    const child = execFile(
      config.CONTROLLER_PYTHON,
      [join(config.CONTROLLER_RUNTIME_DIRECTORY, HELPER)],
      {
        env: {
          ...controllerChildEnvironment(config),
          E2B_API_KEY: providerKey,
          PYTHONDONTWRITEBYTECODE: '1',
        },
        maxBuffer: 1024 ** 2,
        timeout: 30000,
        ...(signal ? { signal } : {}),
      },
      (error, stdout, stderr) => {
        if (error && error.name === 'AbortError') {
          // A cancelled run is not a provider failure; the release keeps no cause.
          const cancelled = new Error(error.message);
          cancelled.name = 'AbortError';
          reject(cancelled);
          return;
        }
        if (error) {
          reject(helperFailure(error.killed ? null : (error.code ?? null), stderr));
          return;
        }
        try {
          resolve(parseJson(stdout));
        } catch {
          reject(unreadableAnswer());
        }
      },
    );
    child.stdin?.on('error', reject);
    child.stdin?.end(JSON.stringify(request));
  });

/** The organization's model secret, decrypted under the controller's own tenant scope. */
export const readProviderModelSecretValue = async ({
  config,
  pool,
  orgId,
  name,
}: {
  config: ExecutionControllerConfig;
  pool: ModelSecretStore;
  orgId: string;
  name: string;
}): Promise<ModelSecretRecord> => {
  const rows = await pool.transaction(async (client) => {
    await client.execute(sql`SELECT set_config('malm.org_id', ${orgId}, true)`);
    const result = await client.execute(
      sql`SELECT org_id,id,revision,key_id,encrypted_token FROM malm.secrets
        WHERE org_id=${orgId}::uuid AND name=${name}
        AND "use"='model' AND status='active' LIMIT 1`,
    );
    return modelSecretRowSchema.parse(result.rows);
  });
  const [row] = rows;
  if (!row) {
    throw missingModelSecret(name);
  }
  const cipher = await loadSecretCipher(config.CONNECTION_KEYS_FILE);
  if (!cipher) {
    throw secretKeyUnavailable();
  }
  const value = readCredentialsPayload(cipher, row).value;
  if (!value) {
    throw missingModelSecret(name);
  }
  return { id: row.id, revision: row.revision, value };
};

/**
 * Push the model secret to the provider before a run and return the name the
 * provider's proxy rule references. The stored metadata records which model
 * secret revision was pushed, so a replaced secret is replaced there too.
 */
export const ensureProviderModelSecret = async ({
  config,
  pool,
  orgId,
  provider,
  modelSecret,
  providerKey,
  run,
  signal,
}: {
  config: ExecutionControllerConfig;
  pool: ModelSecretStore;
  orgId: string;
  provider: string;
  modelSecret: string;
  providerKey: string;
  run?: ProviderSecretRunner;
  signal?: AbortSignal;
}): Promise<string> => {
  signal?.throwIfAborted();
  requireProvider(provider);
  requireProviderKey(provider, providerKey);
  const record = await readProviderModelSecretValue({ config, pool, orgId, name: modelSecret });
  return ensureProviderSecret({
    provider,
    orgId,
    modelSecret,
    record,
    providerKey,
    run:
      run ??
      ((request) =>
        runProviderSecret({ config, providerKey, request, ...(signal ? { signal } : {}) })),
  });
};
