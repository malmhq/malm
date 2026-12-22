import type { ExecutionListItem } from '#/components/executions/execution-status';
import { useQuery } from '@tanstack/react-query';

import type { createApiClient } from '#/lib/api-client';
import { executionQueries } from '#/lib/execution-queries';
import type { ExecutionParams } from '#/lib/execution-queries';
import type { components } from '#/lib/api-schema.gen';

type Status = Pick<ExecutionListItem, 'status' | 'verdict'>;
export type ScenarioStatuses = Map<string, Status>;

const pollMilliseconds = 5000;

type CellStatus =
  components['schemas']['executionResultsResponse']['execution']['scenarios'][number]['status'];

/** The list's status of a scenario the server counted. */
const listStatuses: Record<CellStatus, Status> = {
  passed: { status: 'completed', verdict: 'passed' },
  partial: { status: 'completed', verdict: 'incomplete' },
  failed: { status: 'completed', verdict: 'failed' },
  pending: { status: 'queued', verdict: null },
};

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
        { status, verdict: null },
      ]),
    );
  }
  return new Map(
    (results.data?.execution.scenarios ?? []).map(({ id, status }) => [id, listStatuses[status]]),
  );
};
