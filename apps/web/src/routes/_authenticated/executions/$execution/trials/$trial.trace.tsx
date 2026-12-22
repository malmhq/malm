import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { TrialTrace } from '#/features/trial-trace/trial-trace';

const routeApi = getRouteApi('/_authenticated/executions/$execution/trials/$trial/trace');

const TraceRoute = () => {
  const { execution, trial } = routeApi.useParams();
  const { organizationId } = routeApi.useRouteContext();
  return <TrialTrace organizationId={organizationId} executionId={execution} trialId={trial} />;
};

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial/trace')({
  component: TraceRoute,
});
