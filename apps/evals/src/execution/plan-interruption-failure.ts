import type { EvalConfig, ExecutionError, TrialRecord } from '@malm/eval-contracts';
import { readTrialInterruption } from '../results/interruption/index.ts';

/**
 * Replace an incomplete-trial failure only when every failed trial is an
 * interruption. A thrown Harbor/Docker failure stays as it is. With mixed quota
 * and revoked trials, the earliest failed trial's interruption decides.
 */
export const selectPlanInterruptionFailure = async ({
  directory,
  config,
  failure,
  trials,
  reviewFailed,
}: {
  directory: string;
  config: EvalConfig;
  failure: ExecutionError | undefined;
  trials: ReadonlyArray<TrialRecord>;
  reviewFailed: boolean;
}): Promise<{ failure: ExecutionError | undefined; replaced: ExecutionError | null }> => {
  if (reviewFailed || failure?.code !== 'EVAL_TRIAL_OUTCOME_INCOMPLETE') {
    return { failure, replaced: null };
  }
  const failedTrials = trials.filter((trial) => trial.status === 'failed');
  if (failedTrials.length === 0) {
    return { failure, replaced: null };
  }
  const interruptions = await Promise.all(
    failedTrials.map(async (trial) => {
      const agent = config.agents.trials[trial.coding_agent_index];
      return agent ? readTrialInterruption(directory, trial, agent.auth.kind) : null;
    }),
  );
  const [first] = interruptions;
  if (!first || interruptions.includes(null)) {
    return { failure, replaced: null };
  }
  return { failure: first, replaced: failure };
};
