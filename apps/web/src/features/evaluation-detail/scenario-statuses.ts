import { countKinds } from '#/components/executions/execution-status';
import type { StatusChipKind } from '#/components/executions/execution-status';
import { useQuery } from '@tanstack/react-query';

import type { createApiClient } from '#/lib/api-client';
import { executionQueries } from '#/lib/execution-queries';
import type { ExecutionParams } from '#/lib/execution-queries';

export type ScenarioStatuses = Map<string, StatusChipKind>;

const pollMilliseconds = 5000;

/**
 * One status per scenario from the newest execution: the verdict of its trials once the run is done,
 * a clock while every trial waits, a ring while the run goes on.
 */
export const useScenarioStatuses = (
  api: ReturnType<typeof createApiClient>,
  params: ExecutionParams,
): ScenarioStatuses => {
  const queries = executionQueries(api, params);
  const execution = useQuery({
    ...queries.execution,
    refetchInterval: (query) => (query.state.data?.stage === 'done' ? false : pollMilliseconds),
  });
  const stage = execution.data?.stage;
  const running = stage !== undefined && stage !== 'done';
  const results = useQuery({ ...queries.results, enabled: stage === 'done' });
  if (running) {
    return new Map(
      (execution.data?.live?.scenarios ?? []).map(({ scenario_id, status }) => [
        scenario_id,
        status,
      ]),
    );
  }
  return new Map(
    (results.data?.execution.scenarios ?? []).map(({ id, status }) => [id, countKinds[status]]),
  );
};
