import { createFileRoute } from '@tanstack/react-router';

import { EvaluationsPageHeader } from '#/components/evaluations-page-header';
import { ExecutionsFilters } from '#/features/executions-list/executions-filters';
import { ExecutionsList } from '#/components/executions/executions-list';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

const ExecutionsPage = () => {
  const { organizationId } = Route.useRouteContext();
  const filters = Route.useSearch();
  return (
    <div className="flex flex-col gap-6 px-4 pt-2 pb-6 md:px-8 md:pt-8 md:pb-12">
      <EvaluationsPageHeader />
      <ExecutionsFilters />
      <ExecutionsList organizationId={organizationId} filters={filters} />
    </div>
  );
};

export const Route = createFileRoute('/_authenticated/executions/')({
  validateSearch: executionsSearchSchema,
  component: ExecutionsPage,
});
