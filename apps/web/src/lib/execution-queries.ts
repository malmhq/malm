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
