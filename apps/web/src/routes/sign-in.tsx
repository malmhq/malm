import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, getRouteApi } from '@tanstack/react-router';
import { z } from 'zod';

import { SignInPage } from '#/features/sign-in/sign-in-page';
import { authOptionsQuery } from '#/lib/auth-options-query';

const routeApi = getRouteApi('/sign-in');

const SignIn = () => {
  const { api } = routeApi.useRouteContext();
  const { data } = useSuspenseQuery(authOptionsQuery(api));
  const { redirect } = routeApi.useSearch();
  return <SignInPage options={data} redirect={redirect} />;
};

export const Route = createFileRoute('/sign-in')({
  validateSearch: z.object({ redirect: z.string().optional() }),
  loader: async ({ context }) =>
    await context.queryClient.query({ ...authOptionsQuery(context.api), staleTime: 'static' }),
  component: SignIn,
});
