import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, getRouteApi } from '@tanstack/react-router';
import { z } from 'zod';

import { AcceptInvitation } from '#/features/accept-invitation/accept-invitation';
import { loadInvitation } from '#/features/accept-invitation/load-invitation';
import { authOptionsQuery } from '#/lib/auth-options-query';

const routeApi = getRouteApi('/accept-invitation');

const AcceptInvitationRoute = () => {
  const { api, apiAddress, authClient } = routeApi.useRouteContext();
  const { data: options } = useSuspenseQuery(authOptionsQuery(api));
  return (
    <AcceptInvitation
      apiAddress={apiAddress}
      authClient={authClient}
      emailCode={options.emailCode}
      state={routeApi.useLoaderData()}
    />
  );
};

export const Route = createFileRoute('/accept-invitation')({
  validateSearch: z.object({ id: z.string().optional() }),
  loaderDeps: ({ search }) => ({ id: search.id }),
  loader: async ({ context, deps }) => {
    await context.queryClient.query({
      ...authOptionsQuery(context.api),
      staleTime: 'static',
    });
    return await loadInvitation(context.authClient, deps.id);
  },
  component: AcceptInvitationRoute,
});
