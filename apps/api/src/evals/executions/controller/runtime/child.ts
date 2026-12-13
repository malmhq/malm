import type { ExecutionControllerConfig } from '../config.schema.ts';
import { localChild } from './child-local.ts';
import { assertBoundedChildInput } from './child-input.ts';
import type { BoundedChildInput } from './child-input.ts';

/**
 * Run one sealed entry as a controller-local child in this controller's container.
 * Every entry (trial runtime, capture, grading, report, analysis, preparation and the
 * inspector) runs here; no code places Kubernetes pods any more.
 */
export const runBoundedChild = async (
  config: ExecutionControllerConfig,
  input: BoundedChildInput,
  signal: AbortSignal,
) => {
  signal.throwIfAborted();
  assertBoundedChildInput({ ...input, local: true });
  return localChild(config, { ...input, local: true }, signal);
};
