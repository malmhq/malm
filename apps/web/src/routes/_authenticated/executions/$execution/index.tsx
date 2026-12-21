import { createFileRoute } from '@tanstack/react-router';

import { ExecutionDetail } from '#/features/execution-detail/execution-detail';

const ExecutionDetailRoute = () => {
  const { execution } = Route.useParams();
  const { api, organizationId } = Route.useRouteContext();
  return <ExecutionDetail api={api} executionId={execution} organizationId={organizationId} />;
};

export const Route = createFileRoute('/_authenticated/executions/$execution/')({
  component: ExecutionDetailRoute,
});
