import { LinkButton } from '@malmhq/design-system';
import { Play, TreeStructure } from '@phosphor-icons/react';
import { createFileRoute, Link, Outlet, useRouterState } from '@tanstack/react-router';

import { loadEvaluationDetail } from '#/features/evaluation-detail/evaluation-data';
import { EvaluationHeader } from '#/features/evaluation-detail/evaluation-header';

export const Route = createFileRoute('/_authenticated/evaluations/$evaluation')({
  loader: ({ context, params }) => loadEvaluationDetail(context, params.evaluation),
  errorComponent: () => (
    <main className="text-muted-foreground p-8 text-sm">
      This evaluation could not be loaded. Check the link and that your organization is selected.
    </main>
  ),
  component: () => {
    const { evaluation, lastExecution } = Route.useLoaderData();
    const onExecutions = useRouterState({
      select: (state) => state.location.pathname.endsWith('/executions'),
    });
    return (
      <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-4 md:p-8">
        <EvaluationHeader evaluation={evaluation} lastExecution={lastExecution} />
        <nav aria-label="Evaluation" className="flex gap-1">
          <LinkButton asChild size="sm" variant={onExecutions ? 'ghost' : 'secondary'}>
            <Link from="/evaluations/$evaluation" to=".">
              <TreeStructure />
              Scenarios
            </Link>
          </LinkButton>
          {/* A plain link: the executions tab route (D6b) is not on this branch yet. */}
          <LinkButton
            href={`/evaluations/${evaluation.id}/executions`}
            size="sm"
            variant={onExecutions ? 'secondary' : 'ghost'}
          >
            <Play />
            Executions
          </LinkButton>
        </nav>
        <Outlet />
      </main>
    );
  },
});
