import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { PageContainer } from '#/components/page-container';
import { EvaluationsPageHeader } from '#/components/evaluations-page-header';
import { ExecutionsFilters } from '#/features/executions-list/executions-filters';
import { ExecutionsList } from '#/components/executions/executions-list';
import { executionsSearchSchema } from '#/features/executions-list/executions-search';

const routeApi = getRouteApi('/_authenticated/executions/');
const hourMs = 3_600_000;
const dayMs = 24 * hourMs;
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
  // Whole hours, so coming back to the list reuses the cached pages instead of asking again.
  loader: ({ deps: { range = '7d', ...filters } }) => ({
    ...filters,
    ...(range === 'all'
      ? {}
      : {
          created_after: new Date(
            Math.floor(Date.now() / hourMs) * hourMs - rangeMs[range],
          ).toISOString(),
        }),
  }),
  component: ExecutionsPage,
});
