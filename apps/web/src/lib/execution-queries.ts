import { useQuery } from '@tanstack/react-query';

import type { createApiClient } from '#/lib/api-client';

export interface ExecutionParams {
  orgId: string;
  executionId: string;
}

/** Query options for an execution's detail (with its saved config) and its results file. */
export const executionQueries = (
  api: ReturnType<typeof createApiClient>,
  params: ExecutionParams,
) => ({
  execution: api.queryOptions('get', '/v1/orgs/{orgId}/executions/{executionId}', {
    params: { path: params },
  }),
  results: api.queryOptions('get', '/v1/orgs/{orgId}/executions/{executionId}/results', {
    params: { path: params },
  }),
});

const pollMilliseconds = 5000;

/** The execution, polled until its stage is done; its results once done. */
export const useExecutionDetail = (
  api: ReturnType<typeof createApiClient>,
  params: ExecutionParams,
) => {
  const queries = executionQueries(api, params);
  const execution = useQuery({
    ...queries.execution,
    refetchInterval: (query) => {
      const stage = query.state.data?.stage;
      return stage === undefined || stage === 'done' ? false : pollMilliseconds;
    },
  });
  const stage = execution.data?.stage;
  const running = stage !== undefined && stage !== 'done';
  const results = useQuery({ ...queries.results, enabled: stage === 'done' });
  return { execution, results, running };
};
