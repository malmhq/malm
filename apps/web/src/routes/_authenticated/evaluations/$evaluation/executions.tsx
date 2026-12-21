import { createFileRoute } from '@tanstack/react-router';

import { ExecutionsList } from '#/features/evaluation-executions/executions-list';

export const Route = createFileRoute('/_authenticated/evaluations/$evaluation/executions')({
  component: () => <EvaluationExecutions />,
});

const EvaluationExecutions = () => {
  const { api, organizationId } = Route.useRouteContext();
  const { evaluation } = Route.useParams();
  // shortcut: one page of 100, no paging, when an evaluation has more executions than that.
  const { data } = api.useSuspenseQuery('get', '/v1/orgs/{orgId}/executions', {
    params: {
      path: { orgId: organizationId },
      query: { evaluation_id: evaluation, limit: 100 },
    },
  });
  return <ExecutionsList executions={data.items} />;
};
