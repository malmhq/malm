import { sameJson } from '@malm/contracts';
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
  proofOf,
  proofOfState,
  providerIntentRecord,
  providerSandboxName,
  providerSandboxOf,
  providerSpecOf,
} from './provider-record.ts';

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

/** Proof that the provider holds nothing for the request, which may name no sandbox. */
const absentProof = (request: ProviderControlRequest, sandboxId: string | null) =>
  proofOfState({
    state: 'absent',
    provider: request.provider,
    sandbox_id: sandboxId,
    observed_at: new Date().toISOString(),
  });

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
  // Harbor creates the sandbox inside the run; the controller only observes what it may hold.
  place: (config, operation) => providerSandbox.observe(config, operation),
  observe: async (config, operation, sandbox) => {
    const request = providerControlRequestSchema.parse(operation);
    const found = await findFor(config, request, sandbox ?? null);
    return found
      ? { state: 'ready', sandbox: foundSandbox(request, found), ended: false }
      : { state: 'absent' };
  },
  stop: async (config, operation, sandbox) => {
    const request = providerControlRequestSchema.parse(operation);
    const known = knownSandbox(request, sandbox);
    await kill(config, request, known.id);
    // The key stays for the later release, which may need one more provider call.
    return proofOfState({
      state: 'stopped',
      provider: request.provider,
      sandbox_id: known.id,
      observed_at: new Date().toISOString(),
    });
  },
  release: async (config, operation, { sandbox, acknowledgementSha256 }) => {
    const request = providerControlRequestSchema.parse(operation);
    const known = knownSandbox(request, sandbox);
    if (await remaining(config, request, known)) {
      await kill(config, request, known.id);
    }
    await removeProviderKeyFile(config, request.key_file);
    return proofOfState({
      state: 'released',
      provider: request.provider,
      sandbox_id: known.id,
      acknowledgement_sha256: acknowledgementSha256,
      observed_at: new Date().toISOString(),
    });
  },
  removeUnstarted: async (config, operation, sandbox) => {
    const request = providerControlRequestSchema.parse(operation);
    const known = knownSandbox(request, sandbox);
    if (await remaining(config, request, known)) {
      await kill(config, request, known.id);
    }
    await removeProviderKeyFile(config, request.key_file);
    return proofOfState({
      state: 'released',
      provider: request.provider,
      sandbox_id: known.id,
      observed_at: new Date().toISOString(),
    });
  },
  confirmAbsent: async (config, operation, sandbox) => {
    const request = providerControlRequestSchema.parse(operation);
    if (!sandbox) {
      const found = await findFor(config, request, null);
      if (found) {
        throw new ControllerOperationError(
          'SANDBOX_ORPHAN_REMOVED',
          `A sandbox labelled for this attempt still exists (${found.sandbox_id}) and was not removed; retry its confirmed stop before releasing evidence.`,
        );
      }
      return absentProof(request, null);
    }
    const known = knownSandbox(request, sandbox);
    const found = await findFor(config, request, sandbox);
    if (found) {
      throw new ControllerOperationError(
        'SANDBOX_ORPHAN_REMOVED',
        `The sandbox ${known.id} still exists and was not removed; retry its confirmed stop before releasing evidence.`,
      );
    }
    return absentProof(request, known.id);
  },
  captureReviewer: () => {
    throw new ControllerOperationError(
      'SANDBOX_FEATURE_UNSUPPORTED',
      'Reviewers still run on Malm’s Kubernetes sandbox; provider reviewers arrive with step 7.',
    );
  },

  plannedFor: (intent, operation) => {
    const request = providerControlRequestSchema.parse(operation);
    const spec = providerSpecOf(intent);
    return (
      intent.kind === request.provider &&
      intent.name === providerSandboxName(request.scope) &&
      spec.provider === request.provider &&
      spec.sandbox_timeout_sec === request.sandbox_timeout_sec &&
      intent.labels[intentLabel] === request.intent_id
    );
  },
  artifact: (intent) => providerSpecOf(intent).artifact_sha256,
  refines: (recorded, observed) =>
    recorded.kind === observed.kind &&
    recorded.id === observed.id &&
    sameJson(recorded.labels, observed.labels),
  names: (intent, sandbox) =>
    intent.kind === sandbox.kind &&
    intent.labels[intentLabel] !== undefined &&
    intent.labels[intentLabel] === sandbox.labels[intentLabel],
  placed: (sandbox) => sandbox.id.length > 0,
  startable: (sandbox) => sandbox.id.length > 0,
  stopped: (value, sandbox) => {
    const known = providerSandboxOf(sandbox);
    const parsed = proofOf(value, known.kind);
    return parsed.state === 'stopped' && parsed.sandbox_id === known.id;
  },
  released: (value, sandbox, acknowledgementSha256) => {
    const known = providerSandboxOf(sandbox);
    const parsed = proofOf(value, known.kind);
    return (
      parsed.state === 'released' &&
      parsed.sandbox_id === known.id &&
      (acknowledgementSha256 === null
        ? parsed.acknowledgement_sha256 === undefined
        : parsed.acknowledgement_sha256 === acknowledgementSha256)
    );
  },
  absent: (value, sandbox) => {
    const known = sandbox ? providerSandboxOf(sandbox) : null;
    const parsed = proofOf(value, known?.kind ?? value.kind);
    return parsed.state === 'absent' && parsed.sandbox_id === (known?.id ?? null);
  },
  capturedFrom: () => false,
  grant: () => {
    throw new ControllerOperationError(
      'SANDBOX_FEATURE_UNSUPPORTED',
      'A provider sandbox has no placement grant; reviewers and pods still run on Malm’s Kubernetes sandbox.',
    );
  },
};
