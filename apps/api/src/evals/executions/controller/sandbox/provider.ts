import {
  providerControlRequestSchema,
  sandboxIntentLabel as intentLabel,
  type ProviderControlRequest,
  type Sandbox,
} from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import type { SandboxAdapter } from './adapter.ts';
import { providerControl } from './provider-control.ts';
import {
  controllerProviderKeyFile,
  removeProviderKeyFile,
  sandboxProviderProfile,
} from './provider-profile.ts';
import {
  foundSandbox,
  invalid,
  proofOfState,
  providerIntentRecord,
  providerSandboxOf,
} from './provider-record.ts';
import { controllerLogger } from '../../../../observability/logger.ts';
import { sandboxProviderUnreachable } from './provider-errors.ts';

/** Only the controller's own private state may be read as the provider key. */
const keyFileOf = (
  config: ExecutionControllerConfig,
  operation: ProviderControlRequest,
): string | undefined => {
  const keyFile = operation.key_file;
  return keyFile ? controllerProviderKeyFile(config, keyFile) : undefined;
};

const kill = async (
  config: ExecutionControllerConfig,
  operation: ProviderControlRequest,
  sandboxId: string,
) => {
  const keyFile = keyFileOf(config, operation);
  const confirmed = await providerControl.kill(config, {
    provider: operation.provider,
    sandboxId,
    labels: operation.labels,
    ...(keyFile ? { keyFile } : {}),
  });
  if (!confirmed) {
    throw sandboxProviderUnreachable(
      'The sandbox provider did not confirm the kill; retain the sandbox identity and retry.',
    );
  }
};

const remaining = (
  config: ExecutionControllerConfig,
  operation: ProviderControlRequest,
  sandbox: Pick<Sandbox, 'id' | 'labels'>,
) => {
  const keyFile = keyFileOf(config, operation);
  return providerControl.find(config, {
    provider: operation.provider,
    sandboxId: sandbox.id,
    labels: sandbox.labels,
    ...(keyFile ? { keyFile } : {}),
  });
};

/** The provider's identity for the request's sandbox, refusing another provider's record. */
const knownSandbox = (operation: ProviderControlRequest, sandbox: Sandbox) => {
  const known = providerSandboxOf(sandbox);
  if (known.kind !== operation.provider) {
    throw invalid();
  }
  return known;
};

const findFor = (
  config: ExecutionControllerConfig,
  operation: ProviderControlRequest,
  sandbox: Sandbox | null,
) => {
  const keyFile = keyFileOf(config, operation);
  const labels = { ...operation.labels, [intentLabel]: operation.intent_id };
  const known = sandbox ? knownSandbox(operation, sandbox) : null;
  return providerControl.find(config, {
    provider: operation.provider,
    ...(known ? { sandboxId: known.id } : { labels }),
    ...(keyFile ? { keyFile } : {}),
  });
};

/** A provider that cannot find and delete a sandbox is released through Harbor, unconfirmed. */
const cannotConfirm = (operation: ProviderControlRequest) =>
  !sandboxProviderProfile(operation.provider).canFindAndDelete;

/** Delete what is still running and confirm it; a failed confirmation retries the release. */
const deleteLeftover = async (
  config: ExecutionControllerConfig,
  request: ProviderControlRequest,
  known: ReturnType<typeof providerSandboxOf> | null,
) => {
  if (!known) {
    await stopSandboxesByLabel(config, request);
  } else if (await remaining(config, request, known)) {
    await kill(config, request, known.id);
  }
};

/**
 * Stop every sandbox that carries the operation's labels. Nothing waits for proof of the stop.
 * Returns false when the provider cannot find a sandbox by label, so none was checked for.
 */
export const stopSandboxesByLabel = async (
  config: ExecutionControllerConfig,
  operation: ProviderControlRequest,
) => {
  const request = providerControlRequestSchema.parse(operation);
  const found = cannotConfirm(request) ? null : await findFor(config, request, null);
  if (found) {
    await kill(config, request, found.sandbox_id);
  }
  controllerLogger.info({
    event: 'controller_sandboxes_stopped_by_label',
    provider: request.provider,
    labels: request.labels,
    stopped: found !== null,
  });
  await removeProviderKeyFile(config, request.key_file);
  return !cannotConfirm(request);
};

/** A provider sandbox: Harbor creates it, the start hook reports it, and its provider stops it. */
export const providerSandbox: SandboxAdapter = {
  plan: (config, operation) =>
    Promise.resolve(
      providerIntentRecord({
        operation: providerControlRequestSchema.parse(operation),
        artifactSha256: config.CONTROLLER_RUNTIME_SHA256,
        createdAt: new Date().toISOString(),
      }),
    ),
  observe: async (config, operation, sandbox) => {
    const request = providerControlRequestSchema.parse(operation);
    if (cannotConfirm(request)) {
      return { state: 'absent' };
    }
    const found = await findFor(config, request, sandbox ?? null);
    return found
      ? { state: 'ready', sandbox: foundSandbox(request, found), ended: false }
      : { state: 'absent' };
  },
  stop: async (config, operation, sandbox) => {
    const request = providerControlRequestSchema.parse(operation);
    if (cannotConfirm(request)) {
      return;
    }
    if (!sandbox) {
      await stopSandboxesByLabel(config, request);
      return;
    }
    // The key stays for the later release, which may need one more provider call.
    await kill(config, request, knownSandbox(request, sandbox).id);
  },
  release: async (config, operation, { sandbox, acknowledgementSha256 }) => {
    const request = providerControlRequestSchema.parse(operation);
    const known = sandbox ? knownSandbox(request, sandbox) : null;
    const unconfirmed = cannotConfirm(request);
    if (!unconfirmed) {
      await deleteLeftover(config, request, known);
    }
    await removeProviderKeyFile(config, request.key_file);
    return proofOfState({
      state: unconfirmed ? 'released_unverified' : 'released',
      provider: request.provider,
      sandbox_id: known?.id ?? null,
      ...(acknowledgementSha256 ? { acknowledgement_sha256: acknowledgementSha256 } : {}),
      observed_at: new Date().toISOString(),
    });
  },
};
