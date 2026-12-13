import { join } from 'node:path';
import type { Database } from '../../../../database/connection.ts';
import type { ControllerScope } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { controllerAttemptDirectory } from '../runtime.ts';
import { recoverControllerAttempt } from '../recovery.ts';
import { optionalControllerFact, readControllerFact } from '../state.ts';
import {
  controllerOutcomeSchema,
  controllerRuntimeExitSchema,
  runtimeExitConfirms,
} from './capture.schema.ts';

/** A lost launcher exit cannot turn a saved result into confirmed completion. */
export const readCaptureOutcome = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scope: ControllerScope,
) => {
  const root = controllerAttemptDirectory(config, scope);
  const recovered = await optionalControllerFact(
    join(root, 'recovered-outcome.json'),
    controllerOutcomeSchema,
  );
  const outcome =
    recovered ?? (await readControllerFact(join(root, 'outcome.json'), controllerOutcomeSchema));
  if (recovered) {
    await recoverControllerAttempt(config, pool, scope);
    return recovered;
  }
  const exited = await optionalControllerFact(
    join(root, 'runtime-exit.json'),
    controllerRuntimeExitSchema,
  );
  if (outcome.result.status === 'unknown' || runtimeExitConfirms(exited, outcome.result.status)) {
    return outcome;
  }
  await recoverControllerAttempt(config, pool, scope);
  return readControllerFact(join(root, 'recovered-outcome.json'), controllerOutcomeSchema);
};
