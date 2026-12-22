import { createFileRoute, getRouteApi } from '@tanstack/react-router';

import { ExecutionsList } from '#/components/executions/executions-list';

const routeApi = getRouteApi('/_authenticated/evaluations/$evaluation/executions');

const noFilters = {};

const EvaluationExecutions = () => {
  const { organizationId } = routeApi.useRouteContext();
  const { evaluation } = routeApi.useParams();
  return (
    <ExecutionsList organizationId={organizationId} evaluationId={evaluation} filters={noFilters} />
  );
};

export const Route = createFileRoute('/_authenticated/evaluations/$evaluation/executions')({
  component: EvaluationExecutions,
});
