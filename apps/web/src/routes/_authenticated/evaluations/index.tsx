import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { getActiveOrganizationId } from '#/features/evaluations-list/active-organization';
import { EvaluationsList } from '#/features/evaluations-list/evaluations-list';

export const Route = createFileRoute('/_authenticated/evaluations/')({
  validateSearch: z.object({ q: z.string().optional() }),
  beforeLoad: async ({ context }) => ({
    organizationId: await getActiveOrganizationId(context.authClient),
  }),
  component: () => <EvaluationsRoute />,
});

const EvaluationsRoute = () => {
  const { organizationId } = Route.useRouteContext();
  const { q } = Route.useSearch();
  return <EvaluationsList organizationId={organizationId} query={q ?? ''} />;
};
