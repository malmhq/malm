import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { EvaluationsList } from '#/features/evaluations-list/evaluations-list';

export const Route = createFileRoute('/_authenticated/evaluations/')({
  validateSearch: z.object({ q: z.string().optional() }),
  component: () => <EvaluationsRoute />,
});

const EvaluationsRoute = () => {
  const { organizationId } = Route.useRouteContext();
  const { q } = Route.useSearch();
  return <EvaluationsList organizationId={organizationId} query={q ?? ''} />;
};
