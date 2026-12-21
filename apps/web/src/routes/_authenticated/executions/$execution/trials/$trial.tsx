import { createFileRoute, Outlet } from '@tanstack/react-router';

import { loadTrialData, useTrialData } from '#/features/trial-detail/trial-data';
import { TrialHeader, TrialSwitcher } from '#/features/trial-detail/trial-header';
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
      <TrialHeader trial={trial} />
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <TrialTabs executionId={executionId} trialId={trialId} />
        <TrialSwitcher executionId={executionId} trial={trial} trials={results.execution.trials} />
      </div>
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
  errorComponent: () => (
    <div className="text-muted-foreground p-8 text-sm">
      This trial could not be loaded. Check the link and that your organization is selected.
    </div>
  ),
  component: TrialLayout,
});
