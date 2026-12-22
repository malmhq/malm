import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { useTrialData } from '#/features/trial-detail/trial-data';
import { TrialTrace } from '#/features/trial-trace/trial-trace';

const routeApi = getRouteApi('/_authenticated/executions/$execution/trials/$trial/trace');

const TraceRoute = () => {
  const { execution, trial } = routeApi.useParams();
  const { api, organizationId } = routeApi.useRouteContext();
  const { results } = useTrialData(api, {
    orgId: organizationId,
    executionId: execution,
  });
  const codingAgent = results.execution.trials.find(
    (item) => item.trial_id === trial,
  )?.coding_agent;
  if (codingAgent === undefined) {
    return null;
  }
  return (
    <TrialTrace
      organizationId={organizationId}
      executionId={execution}
      trialId={trial}
      codingAgent={codingAgent}
    />
  );
};

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial/trace')({
  component: TraceRoute,
});
