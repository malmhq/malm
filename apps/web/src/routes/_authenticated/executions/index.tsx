import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { PageContainer } from '#/components/page-container';
import { EvaluationsPageHeader } from '#/components/evaluations-page-header';
import { ExecutionsFilters } from '#/features/executions-list/executions-filters';
import { ExecutionsList } from '#/components/executions/executions-list';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

const routeApi = getRouteApi('/_authenticated/executions/');

const ExecutionsPage = () => {
  const { organizationId } = routeApi.useRouteContext();
  const filters = routeApi.useSearch();
  return (
    <PageContainer>
      <EvaluationsPageHeader>
        <ExecutionsFilters />
      </EvaluationsPageHeader>
      <ExecutionsList organizationId={organizationId} filters={filters} />
    </PageContainer>
  );
};

export const Route = createFileRoute('/_authenticated/executions/')({
  validateSearch: executionsSearchSchema,
  component: ExecutionsPage,
});
