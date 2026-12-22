import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { Overview } from '#/features/trial-detail/overview';
import { checksOf, useTrialData } from '#/features/trial-detail/trial-data';

const routeApi = getRouteApi('/_authenticated/executions/$execution/trials/$trial/');

const TrialOverview = () => {
  const { execution: executionId, trial: trialId } = routeApi.useParams();
  const { api, organizationId: orgId } = routeApi.useRouteContext();
  const { results, execution } = useTrialData(api, { orgId, executionId });
  const trial = results.execution.trials.find((item) => item.trial_id === trialId);
  if (trial === undefined) {
    return null;
  }
  return <Overview trial={trial} checks={checksOf(trial, execution.config_snapshot.scenarios)} />;
};

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial/')({
  component: TrialOverview,
});
