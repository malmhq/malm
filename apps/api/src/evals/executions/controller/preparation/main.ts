import type { Database } from '../../../../database/connection.ts';
import type { ObjectStore } from '@malm/object-storage';
import type { controllerExecutionActionSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import type { ExecutionControllerConfig } from '../config.schema.ts';
import { readControllerActionWork } from '../actions/ownership.ts';
import { failControllerPreparation } from '../actions/preparation.ts';

/**
 * Preparation no longer runs in a Kubernetes builder pod. The install-at-start
 * flow prepares a candidate at setup and during every trial; this action closes
 * with a stable cause until setup records the candidate for a submission.
 */
export const runControllerPreparation = async ({
  pool,
  action,
}: {
  config: ExecutionControllerConfig;
  pool: Database;
  store: ObjectStore;
  action: z.infer<typeof controllerExecutionActionSchema>;
  signal: AbortSignal;
}) => {
  const work = await readControllerActionWork(pool, action.scope);
  if (
    work.prepared_image ||
    work.controller_action.phase !== 'preparation' ||
    work.controller_action.state === 'finished'
  ) {
    return;
  }
  await failControllerPreparation(pool, action.scope, {
    cause: {
      code: 'PREPARATION_UNAVAILABLE',
      message:
        'This controller has no in-cluster preparation builder; prepare the evaluation at setup.',
      next: 'Run malm eval setup for this evaluation, then retry the execution.',
    },
  });
};
