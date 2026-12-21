import { MalmLogo } from '@malmhq/design-system';
import { createFileRoute, redirect } from '@tanstack/react-router';

import { ApproveCard } from '#/features/device/approve-card';
import { CodeCard } from '#/features/device/code-card';
import { claimDeviceCode, listOrganizations, signInHref } from '#/features/device/device-api';
import { normalizeCode } from '#/features/device/device-code';
import { StatusCard } from '#/features/device/status-card';

export const Route = createFileRoute('/device')({
  // The code comes from the raw query string: the router's search parser would turn "2345E678" into a number.
  beforeLoad: async ({ context, location }) => {
    const code = normalizeCode(new URLSearchParams(location.searchStr).get('user_code') ?? '');
    const { data: session } = await context.authClient.getSession();
    if (session === null) {
      throw redirect({ href: signInHref(code) });
    }
    const {
      user: { email },
    } = session;
    if (code === '') {
      return { code, email, screen: 'enterCode' } as const;
    }
    const claim = await claimDeviceCode(context.apiAddress, code);
    if (claim === 'signedOut') {
      throw redirect({ href: signInHref(code) });
    }
    if (claim !== 'approve') {
      return { code, email, screen: claim } as const;
    }
    const organizations = await listOrganizations(context.apiAddress);
    if (organizations === 'signedOut') {
      throw redirect({ href: signInHref(code) });
    }
    if (typeof organizations === 'string') {
      return { code, email, screen: organizations } as const;
    }
    if (organizations.length === 0) {
      return { code, email, screen: 'noOrganization' } as const;
    }
    return { code, email, screen: 'approve', organizations } as const;
  },
  errorComponent: () => <StatusCard screen="failed" />,
  component: () => <DevicePage />,
});

const DevicePage = () => {
  const data = Route.useRouteContext();
  return (
    <main className="bg-background flex min-h-screen flex-col items-center gap-6 px-4 pt-28">
      <MalmLogo size={32} />
      {data.screen === 'approve' ? (
        <ApproveCard code={data.code} email={data.email} organizations={data.organizations} />
      ) : null}
      {data.screen === 'enterCode' ? <CodeCard /> : null}
      {data.screen !== 'approve' && data.screen !== 'enterCode' ? (
        <StatusCard screen={data.screen} />
      ) : null}
    </main>
  );
};
