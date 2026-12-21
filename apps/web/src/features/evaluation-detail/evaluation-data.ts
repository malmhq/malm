import type { QueryClient } from '@tanstack/react-query';
import { z } from 'zod';

import type { createApiClient } from '#/lib/api-client';
import type { createAuthClient } from '#/lib/auth-client';
import type { components } from '#/lib/api-schema.gen';

export type Evaluation = components['schemas']['evaluation'];
export type Scenario = Evaluation['config']['scenarios'][number];

const sessionSchema = z.object({ activeOrganizationId: z.string() });

interface LoaderContext {
  api: ReturnType<typeof createApiClient>;
  authClient: ReturnType<typeof createAuthClient>;
  queryClient: QueryClient;
}

/** Until the app shell exposes the active organization: the Better Auth session carries it. */
const readOrganizationId = async (authClient: LoaderContext['authClient']) => {
  const { data: session } = await authClient.getSession();
  return sessionSchema.parse(session?.session).activeOrganizationId;
};

/** The evaluation, and the newest execution of it: the same one the evaluations list reports. */
export const loadEvaluationDetail = async (context: LoaderContext, evaluationId: string) => {
  const organizationId = await readOrganizationId(context.authClient);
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
