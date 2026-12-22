import type { ExecutionListItem } from '#/components/executions/execution-status';
import { useQuery } from '@tanstack/react-query';

import { createFetchApiClient } from '#/lib/api-client';
import type { createApiClient } from '#/lib/api-client';
import { executionQueries } from '#/lib/execution-queries';
import type { ExecutionParams } from '#/lib/execution-queries';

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

const pollMilliseconds = 5000;
interface TrialItem {
  scenario_id: string;
  status: string;
}

/** Every trial of a running execution, page by page, so no scenario is missing at any size. */
const fetchTrialPages = async (
  client: ReturnType<typeof createFetchApiClient>,
  { orgId, executionId }: ExecutionParams,
  cursor?: string,
): Promise<TrialItem[]> => {
  const { data } = await client.GET('/v1/orgs/{orgId}/executions/{executionId}/trials', {
    params: {
      path: { orgId, executionId },
      query: { limit: 100, ...(cursor === undefined ? {} : { cursor }) },
    },
  });
  const next = data?.next_cursor ?? undefined;
  const rest =
    next === undefined ? [] : await fetchTrialPages(client, { orgId, executionId }, next);
  return [...(data?.items ?? []), ...rest];
};

const runningStatuses = (items: TrialItem[]): ScenarioStatuses => {
  const statuses: ScenarioStatuses = new Map();
  for (const id of new Set(items.map((trial) => trial.scenario_id))) {
    const queued = items
      .filter((trial) => trial.scenario_id === id)
      .every((trial) => trial.status === 'queued');
    statuses.set(id, { status: queued ? 'queued' : 'running', verdict: null });
  }
  return statuses;
};

/**
 * One status per scenario from the newest execution: the verdict of its trials once the run is done,
 * a clock while every trial waits, a ring while the run goes on.
 */
export const useScenarioStatuses = (
  api: ReturnType<typeof createApiClient>,
  apiAddress: string,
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
  const trials = useQuery({
    queryKey: ['scenario-trials', params.executionId],
    queryFn: async () => await fetchTrialPages(createFetchApiClient(apiAddress), params),
    enabled: running,
    refetchInterval: pollMilliseconds,
  });
  if (running) {
    return runningStatuses(trials.data ?? []);
  }
  const statuses: ScenarioStatuses = new Map();
  for (const { id } of results.data?.execution.scenarios ?? []) {
    const own = (results.data?.execution.trials ?? [])
      .filter((trial) => trial.scenario_id === id)
      .map((trial) => trial.result);
    if (own.length > 0) {
      statuses.set(id, { status: 'completed', verdict: verdictOf(own) });
    }
  }
  return statuses;
};
