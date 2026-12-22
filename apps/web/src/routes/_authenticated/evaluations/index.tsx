import { createFileRoute, getRouteApi } from '@tanstack/react-router';
import { z } from 'zod';

import { EvaluationsList } from '#/features/evaluations-list/evaluations-list';

const routeApi = getRouteApi('/_authenticated/evaluations/');

const EvaluationsRoute = () => {
  const { organizationId } = routeApi.useRouteContext();
  const { q } = routeApi.useSearch();
  return <EvaluationsList organizationId={organizationId} query={q ?? ''} />;
};

export const Route = createFileRoute('/_authenticated/evaluations/')({
  validateSearch: z.object({ q: z.string().optional() }),
  component: EvaluationsRoute,
});
