import { execFile } from 'node:child_process';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import type { SandboxSelection } from '@malm/contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerChildEnvironment } from '../control.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import type { ControllerModelSecret } from '../model-secret.ts';
import { heldProviderSecretsSchema, providerSecretAnswerSchema } from './model-secret.schema.ts';
import type { HeldProviderSecret, ProviderSecretAnswer } from './model-secret.schema.ts';
import { providerModelSecretName, sandboxProviderProfile } from './provider-profile.ts';

/**
 * The provider's own SDK stores the model key; Malm only names it in the proxy rule.
 * The controller runs this beside Harbor with the sandbox secret's key in the provider's key variable.
 */
const HELPER = 'dist/eval-runtime/execution/harbor/harbor-model-secret.py';
const SECRET_ID_METADATA = 'malm_secret_id';
const SECRET_REVISION_METADATA = 'malm_secret_revision';

export type ProviderSecretRunner = (request: object) => Promise<unknown>;

/** What the provider store records about the pushed model secret, beyond its value. */
export type ModelSecretRecord = Pick<ControllerModelSecret, 'id' | 'revision' | 'value'>;

const rejectedKey = (message: string) =>
  new ControllerOperationError('SANDBOX_PROVIDER_KEY_REJECTED', message);

const unsupportedProvider = (provider: string) =>
  new ControllerOperationError(
    'SANDBOX_FEATURE_UNSUPPORTED',
    `The ${provider} sandbox has no header proxy to hold the model key; Malm delivers the key to it instead.`,
  );

const unreadableAnswer = () =>
  new ControllerOperationError(
    'SANDBOX_PROVIDER_UNREACHABLE',
    'The sandbox provider returned an unreadable answer; retry the execution.',
  );

const requireProvider = (provider: string) => {
  if (!sandboxProviderProfile(provider).keepsKeyOut) {
    throw unsupportedProvider(provider);
  }
};

const requireProviderCredentials = (
  provider: string,
  providerCredentials: Record<string, string>,
) => {
  if (Object.keys(providerCredentials).length === 0) {
    throw rejectedKey(
      `The ${provider} sandbox secret holds no credentials; replace it with malm secrets replace <name> --secret-stdin before retrying.`,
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
  providerCredentials,
  run,
}: {
  provider: string;
  orgId: string;
  modelSecret: string;
  record: ModelSecretRecord;
  /** The organization's active `sandbox` secret variables; the caller reads them from the selection. */
  providerCredentials: Record<string, string>;
  run: ProviderSecretRunner;
}): Promise<string> => {
  requireProvider(provider);
  requireProviderCredentials(provider, providerCredentials);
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
  if (code === 5) {
    return new ControllerOperationError(
      'SANDBOX_PROVIDER_SECRET_LIMIT',
      'The sandbox provider project holds its maximum number of secrets, so the model key could not be stored.',
      {
        hint: 'Delete unused secrets in the provider project (Malm model keys are named malm-model-*), then retry the execution.',
      },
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
export const runProviderSecret = ({
  config,
  providerCredentials,
  provider,
  request,
  signal,
}: {
  config: ExecutionControllerConfig;
  provider: string;
  providerCredentials: Record<string, string>;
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
          ...providerCredentials,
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
    child.stdin?.end(JSON.stringify({ ...request, provider }));
  });

/**
 * Push the model secret to the provider before a run and return the name the
 * provider's proxy rule references. The stored metadata records which model
 * secret revision was pushed, so a replaced secret is replaced there too.
 */
export const ensureProviderModelSecret = async ({
  config,
  orgId,
  sandbox,
  secret,
  providerCredentials,
  run,
  signal,
}: {
  config: ExecutionControllerConfig;
  orgId: string;
  /** The choice `providerCredentials` was read from; the copy is deleted with the same one. */
  sandbox: SandboxSelection;
  secret: ControllerModelSecret;
  providerCredentials: Record<string, string>;
  run?: ProviderSecretRunner;
  signal?: AbortSignal;
}): Promise<string> => {
  signal?.throwIfAborted();
  const { provider } = sandbox;
  requireProvider(provider);
  requireProviderCredentials(provider, providerCredentials);
  // Recorded before the push, so a crash after it never leaves a key nothing remembers.
  await holdProviderSecret(config, {
    name: providerModelSecretName(orgId, provider, secret.name),
    sandbox,
    orgId,
    secretId: secret.id,
  });
  return ensureProviderSecret({
    provider,
    orgId,
    modelSecret: secret.name,
    record: { id: secret.id, revision: secret.revision, value: secret.value },
    providerCredentials,
    run:
      run ??
      ((request) =>
        runProviderSecret({
          config,
          provider,
          providerCredentials,
          request,
          ...(signal ? { signal } : {}),
        })),
  });
};

/** What this controller pushed to the provider and must take back; mirrored to disk, so a restart remembers it. */
const heldProviderSecrets = new Map<string, HeldProviderSecret>();
/** One name can hold a copy in two provider accounts after the organization changes its sandbox secret. */
const heldKey = ({ name, sandbox }: HeldProviderSecret) => JSON.stringify([name, sandbox.secret]);
const heldFile = (config: ExecutionControllerConfig) =>
  join(config.CONTROLLER_STATE_DIRECTORY, 'provider-secrets.json');
let persisting: Promise<void> = Promise.resolve();

/** Names and organizations only; the provider key is read again from the organization when needed. */
const persistHeldProviderSecrets = (config: ExecutionControllerConfig) => {
  persisting = persisting.then(async () => {
    const pending = heldFile(config) + '.pending';
    await writeFile(pending, JSON.stringify([...heldProviderSecrets.values()]), { mode: 0o600 });
    await rename(pending, heldFile(config));
  });
  return persisting;
};

const holdProviderSecret = (config: ExecutionControllerConfig, held: HeldProviderSecret) => {
  heldProviderSecrets.set(heldKey(held), held);
  return persistHeldProviderSecrets(config);
};

/** Remember what an earlier controller process pushed, so a restart still cleans it up. */
export const loadHeldProviderSecrets = async (config: ExecutionControllerConfig) => {
  const text = await readFile(heldFile(config), 'utf8').catch(() => '[]');
  for (const held of heldProviderSecretsSchema.parse(parseJson(text))) {
    heldProviderSecrets.set(heldKey(held), held);
  }
};

const holdEveryOrgModelSecret = async (names: (orgId: string) => Promise<string[]>) => {
  for (const held of [...heldProviderSecrets.values()]) {
    for (const modelSecret of await names(held.orgId)) {
      const name = providerModelSecretName(held.orgId, held.sandbox.provider, modelSecret);
      const copy = { ...held, name, secretId: '' };
      heldProviderSecrets.set(heldKey(copy), copy);
    }
  }
};

/**
 * Delete the provider-side copies of model keys this controller pushed: the ones whose
 * model secret is no longer active (`stillActive` says so), or all of them on start and shutdown.
 * The next run pushes the key again, so deleting too much is safe; leaking is not, as
 * the provider caps the live secrets per project. A failed delete is reported and stays
 * held for the next pass; it never stops the others.
 */
export const deleteHeldProviderSecrets = async ({
  config,
  providerCredentialsOf,
  report,
  stillActive,
  orgModelSecretNames,
}: {
  config: ExecutionControllerConfig;
  /** The key of the sandbox the copy was pushed to, read when the copy is deleted. */
  providerCredentialsOf: (held: HeldProviderSecret) => Promise<Record<string, string>>;
  report: (error: unknown) => Promise<void>;
  stillActive?: (held: { orgId: string; secretId: string }) => Promise<boolean>;
  /** On start and shutdown: the names of every model secret of an organization this controller pushed for, in case a name's own record was lost. */
  orgModelSecretNames?: (orgId: string) => Promise<string[]>;
}) => {
  if (orgModelSecretNames) {
    await holdEveryOrgModelSecret(orgModelSecretNames);
  }
  for (const [key, held] of [...heldProviderSecrets]) {
    try {
      if (stillActive && held.secretId && (await stillActive(held))) {
        continue;
      }
      providerSecretAnswerSchema.parse(
        await runProviderSecret({
          config,
          provider: held.sandbox.provider,
          providerCredentials: await providerCredentialsOf(held),
          request: { action: 'delete', name: held.name },
        }),
      );
      heldProviderSecrets.delete(key);
      await persistHeldProviderSecrets(config);
    } catch (error) {
      await report(error);
    }
  }
};
