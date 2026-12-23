import { createFileRoute, getRouteApi, Outlet, useMatchRoute } from '@tanstack/react-router';

import { PageContainer } from '#/components/page-container';
import { loadTrialData, useTrialData } from '#/features/trial-detail/trial-data';
import { TrialHeader, TrialMetrics } from '#/features/trial-detail/trial-header';
import { TrialPager } from '#/features/trial-detail/trial-pager';
import { TrialStickyBar } from '#/features/trial-detail/trial-sticky-bar';
import { TrialTabs } from '#/features/trial-detail/trial-tabs';

const routeApi = getRouteApi('/_authenticated/executions/$execution/trials/$trial');

const TrialLayout = () => {
  const { execution: executionId, trial: trialId } = routeApi.useParams();
  const { api, organizationId: orgId } = routeApi.useRouteContext();
  const { results, execution } = useTrialData(api, { orgId, executionId });
  const trial = results.execution.trials.find((item) => item.trial_id === trialId);
  const onOverview = useMatchRoute()({ to: '/executions/$execution/trials/$trial' }) !== false;
  if (trial === undefined) {
    return <p className="p-8">Trial not found.</p>;
  }
  return (
    <PageContainer>
      <TrialStickyBar
        executionId={executionId}
        trial={trial}
        trials={results.execution.trials}
        cells={results.execution.cells}
      >
        <TrialHeader
          executionId={executionId}
          config={execution.config_snapshot}
          trial={trial}
          cells={results.execution.cells}
        />
      </TrialStickyBar>
      <TrialMetrics trial={trial} />
      <div className="flex flex-wrap items-center gap-3">
        <TrialTabs executionId={executionId} trialId={trialId} />
        {onOverview ? null : (
          <TrialPager
            executionId={executionId}
            trial={trial}
            trials={results.execution.trials}
            cells={results.execution.cells}
          />
        )}
      </div>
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
    <div className="p-8 text-sm text-muted-foreground">This trial could not be loaded.</div>
  ),
  component: TrialLayout,
});
