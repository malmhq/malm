import { join } from 'node:path';
import type { Database } from '../../../../database/connection.ts';
import type { ControllerScope } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerAttemptDirectory } from '../runtime.ts';
import { ApiError } from '@malm/contracts';
import { requeueAttempt } from '../requeue.ts';
import { optionalControllerFact, readControllerFact } from '../state.ts';
import {
  controllerOutcomeSchema,
  controllerRuntimeExitSchema,
  runtimeExitConfirms,
} from './capture.schema.ts';

/** A lost launcher exit cannot turn a saved result into confirmed completion: the trial reruns. */
export const readCaptureOutcome = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scope: ControllerScope,
) => {
  const root = controllerAttemptDirectory(config, scope);
  const outcome = await readControllerFact(join(root, 'outcome.json'), controllerOutcomeSchema);
  const exited = await optionalControllerFact(
    join(root, 'runtime-exit.json'),
    controllerRuntimeExitSchema,
  );
  if (outcome.result.status === 'unknown' || runtimeExitConfirms(exited, outcome.result.status)) {
    return outcome;
  }
  await requeueAttempt(config, pool, scope);
  throw new ApiError({
    status: 409,
    code: 'TRIAL_SCOPE_STALE',
    message:
      'The trial ended without a confirmed result and was put back in the queue to rerun from the start.',
  });
};
