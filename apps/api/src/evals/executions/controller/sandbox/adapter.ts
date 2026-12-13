import type { z } from 'zod';
import type {
  controllerReviewerCaptureSchema,
  ProviderControlRequest,
  Sandbox,
  SandboxIntent,
  SandboxProof,
} from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { providerSandbox } from './provider.ts';

/** Every sandbox is a Harbor provider (a hosted provider or local Docker). */
export type SandboxOperation = ProviderControlRequest;

/** `ended` means the sandbox can no longer become ready. */
export type SandboxObservation =
  { state: 'absent' } | { state: 'pending' | 'ready'; sandbox: Sandbox; ended: boolean };

/**
 * The five things the controller does to a trial or reviewer sandbox. `operation` is the saved
 * launch request; each call names the sandbox by it and, once recorded, by its identity. Stored
 * records are opaque: only the adapter reads `spec` or `detail`.
 */
export type SandboxAdapter<Operation = SandboxOperation> = {
  /** Record the intent: name the sandbox and its labels before anything is created. */
  plan: (config: ExecutionControllerConfig, operation: Operation) => Promise<SandboxIntent>;
  /** Find the sandbox by its recorded identity, or by the operation's labels. */
  observe: (
    config: ExecutionControllerConfig,
    operation: Operation,
    sandbox?: Sandbox,
  ) => Promise<SandboxObservation>;
  /** Stop the sandbox by identity, or every sandbox with the operation's labels. Waits for no proof. */
  stop: (
    config: ExecutionControllerConfig,
    operation: Operation,
    sandbox?: Sandbox,
  ) => Promise<void>;
  /** Read a reviewer's output. */
  collect: (
    config: ExecutionControllerConfig,
    operation: Operation,
    sandbox: Sandbox | null,
  ) => Promise<z.infer<typeof controllerReviewerCaptureSchema>>;
  /**
   * Delete the sandbox's workspace once its evidence is acknowledged, or with `null` for the
   * sandbox and the acknowledgement when nothing was captured. Returns the release proof.
   */
  release: (
    config: ExecutionControllerConfig,
    operation: Operation,
    released: { sandbox: Sandbox | null; acknowledgementSha256: string | null },
  ) => Promise<SandboxProof>;
};

/** The controller's sandbox adapter: Harbor is the only sandbox kind. */
export const sandbox: SandboxAdapter = providerSandbox;
