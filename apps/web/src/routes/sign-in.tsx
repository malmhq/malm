import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, getRouteApi } from '@tanstack/react-router';
import { useCallback } from 'react';
import { z } from 'zod';

import { SignInPage } from '#/features/sign-in/sign-in-page';
import { authOptionsQuery } from '#/lib/auth-options-query';

const routeApi = getRouteApi('/sign-in');

const SignIn = () => {
  const { api } = routeApi.useRouteContext();
  const { data } = useSuspenseQuery(authOptionsQuery(api));
  const { redirect, agent } = routeApi.useSearch();
  const navigate = routeApi.useNavigate();
  const showAgent = useCallback(
    (open: boolean) => {
      void navigate({ search: { redirect, ...(open ? { agent: true } : {}) } });
    },
    [navigate, redirect],
  );
  return (
    <SignInPage options={data} redirect={redirect} agentOpen={agent === true} onAgent={showAgent} />
  );
};

export const Route = createFileRoute('/sign-in')({
  // In the address, so Back leaves the agent prompt and a reload keeps it.
  validateSearch: z.object({
    redirect: z.string().optional(),
    agent: z.boolean().optional().catch(false),
  }),
  loader: async ({ context }) =>
    await context.queryClient.query({ ...authOptionsQuery(context.api), staleTime: 'static' }),
  component: SignIn,
});
