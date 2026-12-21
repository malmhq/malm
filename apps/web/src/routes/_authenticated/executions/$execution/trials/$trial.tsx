import { createFileRoute, Outlet } from '@tanstack/react-router';

import { loadTrialData, useTrialData } from '#/features/trial-detail/trial-data';
import { TrialHeader } from '#/features/trial-detail/trial-header';
import { TrialTabs } from '#/features/trial-detail/trial-tabs';

const TrialLayout = () => {
  const { execution: executionId, trial: trialId } = Route.useParams();
  const { api, organizationId: orgId } = Route.useRouteContext();
  const { results } = useTrialData(api, { orgId, executionId });
  const trial = results.execution.trials.find((item) => item.trial_id === trialId);
  if (trial === undefined) {
    return <p className="p-8">Trial not found.</p>;
  }
  return (
    <div className="flex flex-col gap-6 p-8">
      <TrialHeader executionId={executionId} trial={trial} trials={results.execution.trials} />
      <TrialTabs executionId={executionId} trialId={trialId} />
      <Outlet />
    </div>
  );
};

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial')({
  loader: ({ context, params }) =>
    loadTrialData(context.queryClient, context.api, {
      orgId: context.organizationId,
      executionId: params.execution,
    }),
  component: TrialLayout,
});
