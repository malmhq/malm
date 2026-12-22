import type { ExecutionControllerConfig } from '../config.schema.ts';
import { localChild } from './child-local.ts';
import { assertBoundedChildInput } from './child-input.ts';
import type { BoundedChildInput } from './child-input.ts';

/**
 * Every sealed entry kind (trial runtime, capture, grading, report, analysis, preparation,
 * inspector) runs as a controller-local child in this container.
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
