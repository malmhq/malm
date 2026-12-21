import { createFileRoute } from '@tanstack/react-router';

import { ExecutionsList } from '#/components/executions/executions-list';

const noFilters = {};

const EvaluationExecutions = () => {
  const { organizationId } = Route.useRouteContext();
  const { evaluation } = Route.useParams();
  return (
    <ExecutionsList organizationId={organizationId} evaluationId={evaluation} filters={noFilters} />
  );
};

export const Route = createFileRoute('/_authenticated/evaluations/$evaluation/executions')({
  component: EvaluationExecutions,
});
