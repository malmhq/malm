import { Play, TreeStructure } from '@phosphor-icons/react';
import { createFileRoute, Outlet } from '@tanstack/react-router';

import { PageContainer } from '#/components/page-container';
import { RouteTabs } from '#/components/route-tabs';

import { loadEvaluationDetail } from '#/features/evaluation-detail/evaluation-data';
import { EvaluationHeader } from '#/features/evaluation-detail/evaluation-header';

const tabs = (evaluation: string) =>
  [
    {
      to: '/evaluations/$evaluation',
      params: { evaluation },
      exact: true,
      icon: <TreeStructure />,
      label: 'Scenarios',
    },
    {
      to: '/evaluations/$evaluation/executions',
      params: { evaluation },
      icon: <Play />,
      label: 'Executions',
    },
  ] as const;

export const Route = createFileRoute('/_authenticated/evaluations/$evaluation')({
  loader: ({ context, params }) => loadEvaluationDetail(context, params.evaluation),
  errorComponent: () => (
    <div className="text-muted-foreground p-8 text-sm">
      This evaluation could not be loaded. Check the link and that your organization is selected.
    </div>
  ),
  component: () => {
    const { evaluation, lastExecution } = Route.useLoaderData();
    return (
      <PageContainer>
        <EvaluationHeader evaluation={evaluation} lastExecution={lastExecution} />
        <RouteTabs tabs={tabs(evaluation.id)} />
        <Outlet />
      </PageContainer>
    );
  },
});
