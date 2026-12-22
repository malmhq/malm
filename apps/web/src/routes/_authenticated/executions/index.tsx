import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { PageContainer } from '#/components/page-container';
import { EvaluationsPageHeader } from '#/components/evaluations-page-header';
import { ExecutionsFilters } from '#/features/executions-list/executions-filters';
import { ExecutionsList } from '#/components/executions/executions-list';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

const routeApi = getRouteApi('/_authenticated/executions/');
const dayMs = 86_400_000;
const rangeMs = { '24h': dayMs, '7d': 7 * dayMs, '30d': 30 * dayMs };

const ExecutionsPage = () => {
  const { organizationId } = routeApi.useRouteContext();
  const filters = routeApi.useLoaderData();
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
  loaderDeps: ({ search }) => search,
  // One start time per load, so every page of the list asks for the same window.
  loader: ({ deps: { range = '7d', ...filters } }) => ({
    ...filters,
    ...(range === 'all'
      ? {}
      : { created_after: new Date(Date.now() - rangeMs[range]).toISOString() }),
  }),
  component: ExecutionsPage,
});
