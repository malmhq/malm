import type { QueryClient } from '@tanstack/react-query';

import type { createApiClient } from '#/lib/api-client';
import type { components } from '#/lib/api-schema.gen';

export type Evaluation = components['schemas']['evaluation'];
export type Scenario = Evaluation['config']['scenarios'][number];

interface LoaderContext {
  api: ReturnType<typeof createApiClient>;
  organizationId: string;
  queryClient: QueryClient;
}

/** The evaluation, and the newest execution of it: the same one the evaluations list reports. */
export const loadEvaluationDetail = async (context: LoaderContext, evaluationId: string) => {
  const { organizationId } = context;
  const [evaluation, executions] = await Promise.all([
    context.queryClient.fetchQuery(
      context.api.queryOptions('get', '/v1/orgs/{orgId}/evaluations/{evaluationId}', {
        params: { path: { orgId: organizationId, evaluationId } },
      }),
    ),
    context.queryClient.fetchQuery(
      context.api.queryOptions('get', '/v1/orgs/{orgId}/executions', {
        params: {
          path: { orgId: organizationId },
          query: { evaluation_id: evaluationId, limit: 1 },
        },
      }),
    ),
  ]);
  return { evaluation, lastExecution: executions.items[0] ?? null };
};
