import type { Database } from '../../../database/connection.ts';
import type { ControllerScope } from '@malm/eval-contracts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { readRecoveryFacts } from './recovery-facts.ts';
import type { RecoveryFacts } from './recovery-facts.ts';
import { releaseNoStart } from './recovery-no-start.ts';
import { requeueAttempt } from './requeue.ts';

/** No launch was recorded, or its placement was never journaled, and no task started. */
const neverLaunched = ({ row, requested, placement }: RecoveryFacts) =>
  !row.task_may_have_started &&
  (!row.launch_intent || Boolean(requested?.placement_protocol && !placement));

/** An attempt that never started is released; any other interrupted attempt reruns from the start. */
export const recoverControllerAttempt = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scope: ControllerScope,
) => {
  const facts = await readRecoveryFacts(config, pool, scope);
  if (neverLaunched(facts)) {
    return releaseNoStart(facts, false);
  }
  await requeueAttempt(config, pool, scope);
  return 'requeued';
};
