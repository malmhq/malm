import type { z } from 'zod';
import type {
  ControllerPlacement,
  ControllerScope,
  controllerReviewerCaptureSchema,
  KubernetesControlRequest,
  ProviderControlRequest,
  Sandbox,
  SandboxIntent,
  SandboxProof,
} from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { ControllerOperationError } from '../diagnostics.ts';
import { kubernetesSandbox } from './kubernetes.ts';
import { providerSandbox } from './provider.ts';

/** A saved launch request; its protocol decides which sandbox adapter owns it. */
type Operation = KubernetesControlRequest | ProviderControlRequest;
export type SandboxOperation = Operation;

const kubernetesOperation = (operation: Operation): KubernetesControlRequest => {
  if (operation.protocol !== 'controller_kubernetes_v1') {
    throw new ControllerOperationError(
      'SANDBOX_RECORD_INVALID',
      'A stored Kubernetes record names another sandbox kind; retain the sandbox and inspect the record.',
    );
  }
  return operation;
};

const providerOperation = (operation: Operation): ProviderControlRequest => {
  if (operation.protocol !== 'controller_provider_v1') {
    throw new ControllerOperationError(
      'SANDBOX_RECORD_INVALID',
      'A stored provider record names another sandbox kind; retain the sandbox and inspect the record.',
    );
  }
  return operation;
};

const isProvider = (operation: Operation) => operation.protocol === 'controller_provider_v1';

/** `ended` means the sandbox can no longer become ready. */
export type SandboxObservation =
  { state: 'absent' } | { state: 'pending' | 'ready'; sandbox: Sandbox; ended: boolean };

/**
 * What the controller needs from a trial or reviewer sandbox. `operation` is the saved launch
 * request; each call names the sandbox by it and, once recorded, by its identity. Stored
 * records are opaque: only the adapter reads `spec`, `detail` or a proof's contents, and it
 * rejects a record of another kind or a malformed one with `SANDBOX_RECORD_INVALID`.
 */
export type SandboxAdapter<Operation = SandboxOperation> = {
  /** Plan the sandbox and name it before anything is created. */
  plan: (config: ExecutionControllerConfig, operation: Operation) => Promise<SandboxIntent>;
  /** Create the sandbox once; an uncertain create is observed, never repeated. */
  place: (config: ExecutionControllerConfig, operation: Operation) => Promise<SandboxObservation>;
  /** Find the sandbox by its recorded identity, or by the operation's name and labels. */
  observe: (
    config: ExecutionControllerConfig,
    operation: Operation,
    sandbox?: Sandbox,
  ) => Promise<SandboxObservation>;
  stop: (
    config: ExecutionControllerConfig,
    operation: Operation,
    sandbox: Sandbox,
  ) => Promise<SandboxProof>;
  /** Delete the sandbox's workspace once its evidence is acknowledged. */
  release: (
    config: ExecutionControllerConfig,
    operation: Operation,
    acknowledged: { sandbox: Sandbox; acknowledgementSha256: string },
  ) => Promise<SandboxProof>;
  /** Remove a sandbox whose task never started, with no acknowledgement. */
  removeUnstarted: (
    config: ExecutionControllerConfig,
    operation: Operation,
    sandbox: Sandbox,
  ) => Promise<SandboxProof>;
  /** Prove that nothing from the operation exists. */
  confirmAbsent: (
    config: ExecutionControllerConfig,
    operation: Operation,
    sandbox: Sandbox | null,
  ) => Promise<SandboxProof>;
  /** Read a stopped reviewer's output. */
  captureReviewer: (
    config: ExecutionControllerConfig,
    operation: Operation,
    sandbox: Sandbox | null,
  ) => Promise<z.infer<typeof controllerReviewerCaptureSchema>>;

  /** The intent is the one `plan` makes for this operation. */
  plannedFor: (intent: SandboxIntent, operation: Operation) => boolean;
  /** The sealed controller release the sandbox was planned with. */
  artifact: (intent: SandboxIntent) => string;
  /** `observed` is `recorded` with at most new facts added, such as its host binding. */
  refines: (recorded: Sandbox, observed: Sandbox) => boolean;
  /** The sandbox is the one the intent names. */
  names: (intent: SandboxIntent, sandbox: Sandbox) => boolean;
  /** The sandbox is bound to a host, so it may be running. */
  placed: (sandbox: Sandbox) => boolean;
  /** The sandbox's host and workspace are bound, so its task may start. */
  startable: (sandbox: Sandbox) => boolean;
  /** The proof shows this sandbox stopped. */
  stopped: (proof: SandboxProof, sandbox: Sandbox) => boolean;
  /**
   * The proof shows this sandbox's workspace deleted, after the given acknowledgement or,
   * with `null`, without one.
   */
  released: (
    proof: SandboxProof,
    sandbox: Sandbox,
    acknowledgementSha256: string | null,
  ) => boolean;
  /** The proof shows nothing was placed for this unplaced sandbox, or for none. */
  absent: (proof: SandboxProof, sandbox: Sandbox | null) => boolean;
  /** The reviewer capture was read from this sandbox. */
  capturedFrom: (
    capture: z.infer<typeof controllerReviewerCaptureSchema>,
    sandbox: Sandbox,
  ) => boolean;
  // shortcut: the trial runtime's grant still carries the pod and launch intent; #144 PR 3 removes it.
  grant: (scope: ControllerScope, intent: SandboxIntent, sandbox: Sandbox) => ControllerPlacement;
};

/** The controller's sandbox adapter: Kubernetes keeps today's helper; a provider drives Harbor. */
export const sandbox: SandboxAdapter = {
  plan: (config, operation) =>
    isProvider(operation)
      ? providerSandbox.plan(config, providerOperation(operation))
      : kubernetesSandbox.plan(config, kubernetesOperation(operation)),
  place: (config, operation) =>
    isProvider(operation)
      ? providerSandbox.place(config, providerOperation(operation))
      : kubernetesSandbox.place(config, kubernetesOperation(operation)),
  observe: (config, operation, current) =>
    isProvider(operation)
      ? providerSandbox.observe(config, providerOperation(operation), current)
      : kubernetesSandbox.observe(config, kubernetesOperation(operation), current),
  stop: (config, operation, current) =>
    isProvider(operation)
      ? providerSandbox.stop(config, providerOperation(operation), current)
      : kubernetesSandbox.stop(config, kubernetesOperation(operation), current),
  release: (config, operation, acknowledged) =>
    isProvider(operation)
      ? providerSandbox.release(config, providerOperation(operation), acknowledged)
      : kubernetesSandbox.release(config, kubernetesOperation(operation), acknowledged),
  removeUnstarted: (config, operation, current) =>
    isProvider(operation)
      ? providerSandbox.removeUnstarted(config, providerOperation(operation), current)
      : kubernetesSandbox.removeUnstarted(config, kubernetesOperation(operation), current),
  confirmAbsent: (config, operation, current) =>
    isProvider(operation)
      ? providerSandbox.confirmAbsent(config, providerOperation(operation), current)
      : kubernetesSandbox.confirmAbsent(config, kubernetesOperation(operation), current),
  captureReviewer: (config, operation, current) =>
    isProvider(operation)
      ? providerSandbox.captureReviewer(config, providerOperation(operation), current)
      : kubernetesSandbox.captureReviewer(config, kubernetesOperation(operation), current),

  plannedFor: (intent, operation) =>
    isProvider(operation)
      ? providerSandbox.plannedFor(intent, providerOperation(operation))
      : kubernetesSandbox.plannedFor(intent, kubernetesOperation(operation)),
  artifact: (intent) =>
    intent.kind === 'kubernetes'
      ? kubernetesSandbox.artifact(intent)
      : providerSandbox.artifact(intent),
  refines: (recorded, observed) =>
    recorded.kind === 'kubernetes'
      ? kubernetesSandbox.refines(recorded, observed)
      : providerSandbox.refines(recorded, observed),
  names: (intent, current) =>
    intent.kind === 'kubernetes'
      ? kubernetesSandbox.names(intent, current)
      : providerSandbox.names(intent, current),
  placed: (current) =>
    current.kind === 'kubernetes'
      ? kubernetesSandbox.placed(current)
      : providerSandbox.placed(current),
  startable: (current) =>
    current.kind === 'kubernetes'
      ? kubernetesSandbox.startable(current)
      : providerSandbox.startable(current),
  stopped: (proof, current) =>
    current.kind === 'kubernetes'
      ? kubernetesSandbox.stopped(proof, current)
      : providerSandbox.stopped(proof, current),
  released: (proof, current, acknowledgementSha256) =>
    current.kind === 'kubernetes'
      ? kubernetesSandbox.released(proof, current, acknowledgementSha256)
      : providerSandbox.released(proof, current, acknowledgementSha256),
  absent: (proof, current) =>
    (current?.kind ?? proof.kind) === 'kubernetes'
      ? kubernetesSandbox.absent(proof, current)
      : providerSandbox.absent(proof, current),
  capturedFrom: (capture, current) =>
    current.kind === 'kubernetes'
      ? kubernetesSandbox.capturedFrom(capture, current)
      : providerSandbox.capturedFrom(capture, current),
  grant: (scope, intent, current) =>
    intent.kind === 'kubernetes'
      ? kubernetesSandbox.grant(scope, intent, current)
      : providerSandbox.grant(scope, intent, current),
};
