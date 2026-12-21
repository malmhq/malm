import { MalmLogo } from '@malmhq/design-system';
import { createFileRoute, redirect } from '@tanstack/react-router';
import { z } from 'zod';

import { ApproveCard } from '#/features/device/approve-card';
import { claimDeviceCode, listOrganizations } from '#/features/device/device-api';
import { StatusCard } from '#/features/device/status-card';

const searchSchema = z.object({ user_code: z.string().optional() });

const normalizeCode = (value: string) => value.replaceAll(/[^a-zA-Z0-9]/g, '').toUpperCase();

/** Signed out, or the session ended: sign in, then come back to `/device` with the code. */
const signInRedirect = (code: string) =>
  redirect({
    href: `/sign-in?${new URLSearchParams({ redirect: `/device?${new URLSearchParams({ user_code: code })}` })}`,
  });

export const Route = createFileRoute('/device')({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => ({ code: normalizeCode(search.user_code ?? '') }),
  beforeLoad: async ({ context, search }) => {
    const { data: session } = await context.authClient.getSession();
    if (session === null) {
      throw signInRedirect(normalizeCode(search.user_code ?? ''));
    }
    return { email: session.user.email };
  },
  loader: async ({ context, deps }) => {
    if (deps.code === '') {
      return { screen: 'invalid' } as const;
    }
    const claim = await claimDeviceCode(context.apiAddress, deps.code);
    if (claim === 'signedOut') {
      throw signInRedirect(deps.code);
    }
    if (claim !== 'approve') {
      return { screen: claim } as const;
    }
    const organizations = await listOrganizations(context.apiAddress);
    return organizations.length === 0
      ? ({ screen: 'noOrganization' } as const)
      : ({ screen: 'approve', organizations } as const);
  },
  component: () => <DevicePage />,
});

const DevicePage = () => {
  const { email } = Route.useRouteContext();
  const { code } = Route.useLoaderDeps();
  const data = Route.useLoaderData();
  return (
    <main className="flex min-h-screen flex-col items-center gap-6 bg-background px-4 pt-28">
      <MalmLogo size={32} />
      {data.screen === 'approve' ? (
        <ApproveCard code={code} email={email} organizations={data.organizations} />
      ) : (
        <StatusCard screen={data.screen} />
      )}
    </main>
  );
};
