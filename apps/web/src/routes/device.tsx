import { createFileRoute, getRouteApi, redirect } from '@tanstack/react-router';

import { AuthPage } from '#/components/auth/auth-page';
import { ApproveCard } from '#/features/device/approve-card';
import { CodeCard } from '#/features/device/code-card';
import { claimDeviceCode, listOrganizations, signInHref } from '#/features/device/device-api';
import { normalizeCode } from '#/features/device/device-code';
import { StatusCard } from '#/features/device/status-card';
import { readSession } from '#/lib/auth-client';
import { readDomainChoice } from '#/features/join-organization/domain-choice';

const routeApi = getRouteApi('/device');

const DevicePage = () => {
  const data = routeApi.useRouteContext();
  return (
    <AuthPage>
      {data.screen === 'approve' ? (
        <ApproveCard code={data.code} email={data.email} organizations={data.organizations} />
      ) : null}
      {data.screen === 'enterCode' ? <CodeCard /> : null}
      {data.screen !== 'approve' && data.screen !== 'enterCode' ? (
        <StatusCard screen={data.screen} />
      ) : null}
    </AuthPage>
  );
};

export const Route = createFileRoute('/device')({
  // The code comes from the raw query string: the router's search parser would turn "2345E678" into a number.
  beforeLoad: async ({ context, location }) => {
    const code = normalizeCode(new URLSearchParams(location.searchStr).get('user_code') ?? '');
    const session = await readSession(context.authClient);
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
      // The CLI login goes through the same choice as the web app, then comes back here.
      const { status } = await readDomainChoice(context.authClient);
      if (status !== 'none') {
        const back = `/device?${new URLSearchParams({ user_code: code })}`;
        throw redirect({ to: '/join-organization', search: { redirect: back } });
      }
      return { code, email, screen: 'noOrganization' } as const;
    }
    return { code, email, screen: 'approve', organizations } as const;
  },
  errorComponent: () => <StatusCard screen="failed" />,
  component: DevicePage,
});
