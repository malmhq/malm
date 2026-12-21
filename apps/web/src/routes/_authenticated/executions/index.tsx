import { createFileRoute } from '@tanstack/react-router';

import { PageContainer } from '#/components/page-container';
import { EvaluationsPageHeader } from '#/components/evaluations-page-header';
import { ExecutionsFilters } from '#/features/executions-list/executions-filters';
import { ExecutionsList } from '#/components/executions/executions-list';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

const ExecutionsPage = () => {
  const { organizationId } = Route.useRouteContext();
  const filters = Route.useSearch();
  return (
    <PageContainer>
      <EvaluationsPageHeader />
      <ExecutionsFilters />
      <ExecutionsList organizationId={organizationId} filters={filters} />
    </PageContainer>
  );
};

export const Route = createFileRoute('/_authenticated/executions/')({
  validateSearch: executionsSearchSchema,
  component: ExecutionsPage,
});
