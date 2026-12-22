import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { ExecutionDetail } from '#/features/execution-detail/execution-detail';

const routeApi = getRouteApi('/_authenticated/executions/$execution/');

const ExecutionDetailRoute = () => {
  const { execution } = routeApi.useParams();
  const { api, organizationId } = routeApi.useRouteContext();
  return <ExecutionDetail api={api} executionId={execution} organizationId={organizationId} />;
};

export const Route = createFileRoute('/_authenticated/executions/$execution/')({
  component: ExecutionDetailRoute,
});
