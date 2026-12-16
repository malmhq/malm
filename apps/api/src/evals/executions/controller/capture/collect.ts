import { join } from 'node:path';
import type { ControllerScope } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { optionalControllerFact } from '../state.ts';
import { controllerAttemptDirectory } from '../runtime.ts';
import { controllerCollectedCaptureSchema } from './capture.schema.ts';
import { scopeHash } from './collect.shared.ts';
import type { CaptureSubject } from './collect.shared.ts';
import { collectProviderCapture } from './collect-provider.ts';
import { InvariantError } from '@malm/contracts';

const readRetainedCapture = async (
  config: ExecutionControllerConfig,
  scope: ControllerScope,
  root: string,
) => {
  const previous = await optionalControllerFact(
    join(root, 'capture-collected.json'),
    controllerCollectedCaptureSchema,
  );
  if (
    previous &&
    (scopeHash(previous.scope) !== scopeHash(scope) ||
      previous.artifact_sha256 !== config.CONTROLLER_RUNTIME_SHA256 ||
      previous.result.directory !== join(root, 'capture', 'sealed'))
  ) {
    throw new InvariantError('Retained capture belongs to another scope or release.');
  }
  return previous?.result;
};

/**
 * Offline capture reads saved trial evidence. Every sandbox kind is a Harbor
 * provider now, so capture always reads the controller's own workspace.
 */
export const collectControllerCapture = async (
  config: ExecutionControllerConfig,
  subject: CaptureSubject,
  signal: AbortSignal,
) => {
  const root = controllerAttemptDirectory(config, subject.scope);
  const previous = await readRetainedCapture(config, subject.scope, root);
  if (previous) {
    return previous;
  }
  return collectProviderCapture(config, subject, { root, signal });
};
