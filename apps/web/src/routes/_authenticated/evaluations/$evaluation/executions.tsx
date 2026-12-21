import { createFileRoute } from '@tanstack/react-router';

<<<<<<< HEAD
import { ExecutionsList } from '#/components/executions-list';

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
=======
// Placeholder until D6b's executions tab replaces this file.
export const Route = createFileRoute('/_authenticated/evaluations/$evaluation/executions')({
  component: () => <p className="text-muted-foreground text-sm">Executions are coming soon.</p>,
>>>>>>> ab87ff49 (feat(web): evaluation tabs use RouteTabs, extended with route params)
});
