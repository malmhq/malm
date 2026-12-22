import type { ExecutionListItem } from '#/components/executions/execution-status';
import type { createApiClient } from '#/lib/api-client';
import { useExecutionDetail } from '#/lib/execution-queries';

type Status = Pick<ExecutionListItem, 'status' | 'verdict'>;
export type ScenarioStatuses = Map<string, Status>;

/** All passed, none passed, or some of each: the verdict the executions list gives a run. */
const verdictOf = (results: string[]): Status['verdict'] => {
  const passed = results.filter((result) => result === 'passed').length;
  if (passed === results.length) {
    return 'passed';
  }
  return passed === 0 ? 'failed' : 'incomplete';
};

/**
 * One status per scenario from the newest execution: the verdict of its trials once the run is done,
 * a clock while every trial waits, a ring while the run goes on.
 */
export const useScenarioStatuses = (
  api: ReturnType<typeof createApiClient>,
  params: { orgId: string; executionId: string },
): ScenarioStatuses => {
  const { results, trials, running } = useExecutionDetail(api, params);
  const statuses: ScenarioStatuses = new Map();
  if (running) {
    const scenarioIds = new Set(trials.data?.items.map((trial) => trial.scenario_id));
    for (const id of scenarioIds) {
      const own = trials.data?.items.filter((trial) => trial.scenario_id === id) ?? [];
      const queued = own.every((trial) => trial.status === 'queued');
      statuses.set(id, {
        status: queued ? 'queued' : 'running',
        verdict: null,
      });
    }
  } else if (results.data) {
    for (const { id } of results.data.execution.scenarios) {
      const own = results.data.execution.trials
        .filter((trial) => trial.scenario_id === id)
        .map((trial) => trial.result);
      if (own.length > 0) {
        statuses.set(id, { status: 'completed', verdict: verdictOf(own) });
      }
    }
  }
  return statuses;
};
