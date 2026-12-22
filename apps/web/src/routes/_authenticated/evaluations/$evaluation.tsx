import { PlayIcon, TreeStructureIcon } from '@phosphor-icons/react';
import { createFileRoute, getRouteApi, Outlet } from '@tanstack/react-router';

import { PageContainer } from '#/components/page-container';
import { RouteTabs } from '#/components/route-tabs';

import { loadEvaluationDetail } from '#/features/evaluation-detail/evaluation-data';
import { EvaluationHeader } from '#/features/evaluation-detail/evaluation-header';

const routeApi = getRouteApi('/_authenticated/evaluations/$evaluation');

const tabs = (evaluation: string) =>
  [
    {
      to: '/evaluations/$evaluation',
      params: { evaluation },
      exact: true,
      icon: <TreeStructureIcon />,
      label: 'Scenarios',
    },
    {
      to: '/evaluations/$evaluation/executions',
      params: { evaluation },
      icon: <PlayIcon />,
      label: 'Executions',
    },
  ] as const;

const EvaluationLayout = () => {
  const { evaluation, lastExecution } = routeApi.useLoaderData();
  return (
    <PageContainer>
      <EvaluationHeader evaluation={evaluation} lastExecution={lastExecution} />
      <RouteTabs tabs={tabs(evaluation.id)} />
      <Outlet />
    </PageContainer>
  );
};

export const Route = createFileRoute('/_authenticated/evaluations/$evaluation')({
  loader: async ({ context, params }) => await loadEvaluationDetail(context, params.evaluation),
  errorComponent: () => (
    <div className="p-8 text-sm text-muted-foreground">
      This evaluation could not be loaded. Check the link and that your organization is selected.
    </div>
  ),
  component: EvaluationLayout,
});
