import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, getRouteApi } from '@tanstack/react-router';
import { z } from 'zod';

import { AcceptInvitation } from '#/features/accept-invitation/accept-invitation';
import { loadInvitation } from '#/features/accept-invitation/load-invitation';
import { redirectTarget } from '#/features/sign-in/redirect-target';
import { authOptionsQuery } from '#/lib/auth-options-query';

const routeApi = getRouteApi('/accept-invitation');

const AcceptInvitationRoute = () => {
  const { api, apiAddress, authClient } = routeApi.useRouteContext();
  const { data: options } = useSuspenseQuery(authOptionsQuery(api));
  const { redirect } = routeApi.useSearch();
  return (
    <AcceptInvitation
      apiAddress={apiAddress}
      authClient={authClient}
      options={options}
      state={routeApi.useLoaderData()}
      target={redirectTarget(redirect, apiAddress)}
    />
  );
};

export const Route = createFileRoute('/accept-invitation')({
  // `redirect`: where the person was going, as the device page, before the invitation.
  validateSearch: z.object({ id: z.string().optional(), redirect: z.string().optional() }),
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
