import { useSuspenseQuery } from '@tanstack/react-query';
import { createFileRoute, getRouteApi } from '@tanstack/react-router';
import { z } from 'zod';

import { SignInPage } from '#/features/sign-in/sign-in-page';

const routeApi = getRouteApi('/sign-in');

const SignIn = () => {
  const { api } = routeApi.useRouteContext();
  const { data } = useSuspenseQuery(api.queryOptions('get', '/v1/public/auth-options'));
  const { redirect } = routeApi.useSearch();
  return <SignInPage options={data} redirect={redirect} />;
};

export const Route = createFileRoute('/sign-in')({
  validateSearch: z.object({ redirect: z.string().optional() }),
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(context.api.queryOptions('get', '/v1/public/auth-options')),
  component: SignIn,
});
