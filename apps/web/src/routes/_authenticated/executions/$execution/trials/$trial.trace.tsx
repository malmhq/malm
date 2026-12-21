import { createFileRoute } from '@tanstack/react-router';

import { TrialTrace } from '#/features/trial-trace/trial-trace';

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial/trace')({
  component: () => {
    const { execution, trial } = Route.useParams();
    const { organizationId } = Route.useRouteContext();
    return <TrialTrace organizationId={organizationId} executionId={execution} trialId={trial} />;
  },
});
