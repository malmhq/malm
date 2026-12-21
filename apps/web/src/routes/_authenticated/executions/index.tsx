import { createFileRoute } from '@tanstack/react-router';

import { RouteTabs } from '#/components/route-tabs';
import { ExecutionsList } from '#/components/executions-list';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

const tabs = [
  { to: '/executions', label: 'Executions' },
  { to: '/evaluations', label: 'Evaluations' },
] as const;

const ExecutionsPage = () => {
  const { organizationId } = Route.useRouteContext();
  const filters = Route.useSearch();
  return (
    <div className="flex flex-col gap-6 px-4 pt-2 pb-6 md:px-8 md:pt-8 md:pb-12">
      <div>
        <h1 className="text-2xl font-medium">Evaluations</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Executions record each time an evaluation was started. Evaluations define what to test.
        </p>
      </div>
      <RouteTabs tabs={tabs} />
      <ExecutionsList organizationId={organizationId} filters={filters} />
    </div>
  );
};

export const Route = createFileRoute('/_authenticated/executions/')({
  validateSearch: executionsSearchSchema,
  component: ExecutionsPage,
});
