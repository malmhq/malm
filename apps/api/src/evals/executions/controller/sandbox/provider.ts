import {
  providerControlRequestSchema,
  sandboxIntentLabel as intentLabel,
  type ProviderControlRequest,
  type Sandbox,
} from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import type { SandboxAdapter } from './adapter.ts';
import { providerControl } from './provider-control.ts';
import { controllerProviderKeyFile, removeProviderKeyFile } from './provider-profile.ts';
import {
  foundSandbox,
  invalid,
  proofOfState,
  providerIntentRecord,
  providerSandboxOf,
} from './provider-record.ts';
import { controllerLogger } from '../../../../observability/logger.ts';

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
    throw new ControllerOperationError(
      'SANDBOX_PROVIDER_UNREACHABLE',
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

/** Stop every sandbox that carries the operation's labels. Nothing waits for proof of the stop. */
export const stopSandboxesByLabel = async (
  config: ExecutionControllerConfig,
  operation: ProviderControlRequest,
) => {
  const request = providerControlRequestSchema.parse(operation);
  const found = await findFor(config, request, null);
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
    const found = await findFor(config, request, sandbox ?? null);
    return found
      ? { state: 'ready', sandbox: foundSandbox(request, found), ended: false }
      : { state: 'absent' };
  },
  stop: async (config, operation, sandbox) => {
    const request = providerControlRequestSchema.parse(operation);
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
    if (known && (await remaining(config, request, known))) {
      await kill(config, request, known.id);
    } else if (!known) {
      await stopSandboxesByLabel(config, request);
    }
    await removeProviderKeyFile(config, request.key_file);
    return proofOfState({
      state: 'released',
      provider: request.provider,
      sandbox_id: known?.id ?? null,
      ...(acknowledgementSha256 ? { acknowledgement_sha256: acknowledgementSha256 } : {}),
      observed_at: new Date().toISOString(),
    });
  },
};
