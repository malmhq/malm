import { createFileRoute } from '@tanstack/react-router';

import { getActiveOrganizationId } from '#/features/trial-trace/active-organization';
import { TrialTrace } from '#/features/trial-trace/trial-trace';

export const Route = createFileRoute(
  '/_authenticated/executions/$executionId/trials/$trialId/trace',
)({
  loader: async ({ context }) => ({
    organizationId: await getActiveOrganizationId(context.authClient),
  }),
  component: () => {
    const { executionId, trialId } = Route.useParams();
    const { organizationId } = Route.useLoaderData();
    return (
      <TrialTrace organizationId={organizationId} executionId={executionId} trialId={trialId} />
    );
  },
});
