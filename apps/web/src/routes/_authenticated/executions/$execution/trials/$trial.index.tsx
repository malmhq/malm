import { createFileRoute } from '@tanstack/react-router';

import { Overview } from '#/features/trial-detail/overview';
import { checksOf, useTrialData } from '#/features/trial-detail/trial-data';

const TrialOverview = () => {
  const { execution: executionId, trial: trialId } = Route.useParams();
  const { api, organizationId: orgId } = Route.useRouteContext();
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
