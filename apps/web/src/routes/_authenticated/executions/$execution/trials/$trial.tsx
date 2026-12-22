import { createFileRoute, getRouteApi, Outlet } from '@tanstack/react-router';

import { PageContainer } from '#/components/page-container';
import { loadTrialData, useTrialData } from '#/features/trial-detail/trial-data';
import { TrialHeader, TrialMetrics } from '#/features/trial-detail/trial-header';
import { TrialStickyBar } from '#/features/trial-detail/trial-sticky-bar';
import { TrialTabs } from '#/features/trial-detail/trial-tabs';

const routeApi = getRouteApi('/_authenticated/executions/$execution/trials/$trial');

const TrialLayout = () => {
  const { execution: executionId, trial: trialId } = routeApi.useParams();
  const { api, organizationId: orgId } = routeApi.useRouteContext();
  const { results, execution } = useTrialData(api, { orgId, executionId });
  const trial = results.execution.trials.find((item) => item.trial_id === trialId);
  if (trial === undefined) {
    return <p className="p-8">Trial not found.</p>;
  }
  return (
    <PageContainer>
      <TrialStickyBar executionId={executionId} trial={trial}>
        <TrialHeader
          executionId={executionId}
          config={execution.config_snapshot}
          trial={trial}
          trials={results.execution.trials}
        />
      </TrialStickyBar>
      <TrialMetrics trial={trial} />
      <TrialTabs executionId={executionId} trialId={trialId} />
      <Outlet />
    </PageContainer>
  );
};

export const Route = createFileRoute('/_authenticated/executions/$execution/trials/$trial')({
  loader: async ({ context, params }) =>
    await loadTrialData(context.queryClient, context.api, {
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
