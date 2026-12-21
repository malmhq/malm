import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { AcceptInvitation } from '#/features/accept-invitation/accept-invitation';
import { loadInvitation } from '#/features/accept-invitation/load-invitation';

const AcceptInvitationRoute = () => {
  const { authClient } = Route.useRouteContext();
  return <AcceptInvitation authClient={authClient} state={Route.useLoaderData()} />;
};

export const Route = createFileRoute('/accept-invitation')({
  validateSearch: z.object({ id: z.string().optional() }),
  loaderDeps: ({ search }) => ({ id: search.id }),
  loader: ({ context, deps }) => loadInvitation(context.authClient, deps.id),
  component: AcceptInvitationRoute,
});
