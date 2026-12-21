import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { AcceptInvitation } from '#/features/accept-invitation/accept-invitation';
import { loadInvitation } from '#/features/accept-invitation/load-invitation';

const AcceptInvitationRoute = () => {
  const { api, apiAddress, authClient } = Route.useRouteContext();
  const { data: options } = useSuspenseQuery(api.queryOptions('get', '/v1/public/auth-options'));
  return (
    <AcceptInvitation
      apiAddress={apiAddress}
      authClient={authClient}
      emailCode={options.emailCode}
      state={Route.useLoaderData()}
    />
  );
};

export const Route = createFileRoute('/accept-invitation')({
  validateSearch: z.object({ id: z.string().optional() }),
  loaderDeps: ({ search }) => ({ id: search.id }),
  loader: async ({ context, deps }) => {
    await context.queryClient.ensureQueryData(
      context.api.queryOptions('get', '/v1/public/auth-options'),
    );
    return loadInvitation(context.authClient, deps.id);
  },
  component: AcceptInvitationRoute,
});
