import { createFileRoute, getRouteApi, redirect } from '@tanstack/react-router';
import { z } from 'zod';

import { AuthPage } from '#/components/auth/auth-page';
import { StatusCard } from '#/features/device/status-card';
import { JoinOrganization } from '#/features/join-organization/join-organization';
import { redirectTarget } from '#/features/sign-in/redirect-target';
import { forgetSessionContext } from '#/lib/active-organization';
import { readSession } from '#/lib/auth-client';
import { readDomainChoice } from '#/features/join-organization/domain-choice';

const routeApi = getRouteApi('/join-organization');

const JoinOrganizationPage = () => {
  const { organization, email, userName, target } = routeApi.useRouteContext();
  return (
    <AuthPage>
      <JoinOrganization
        email={email}
        organization={organization}
        target={target}
        userName={userName}
      />
    </AuthPage>
  );
};

export const Route = createFileRoute('/join-organization')({
  validateSearch: z.object({ redirect: z.string().optional() }),
  beforeLoad: async ({ context, location, search }) => {
    const session = await readSession(context.authClient);
    if (session === null) {
      throw redirect({ to: '/sign-in', search: { redirect: location.href } });
    }
    const choice = await readDomainChoice(context.authClient);
    if (choice.status === 'invitation') {
      throw redirect({
        to: '/accept-invitation',
        search: { id: choice.invitationId, redirect: search.redirect },
      });
    }
    const target = redirectTarget(search.redirect, context.apiAddress);
    if (choice.status !== 'choice') {
      forgetSessionContext(context.queryClient);
      throw redirect({ href: target });
    }
    const { email, name } = session.user;
    return { organization: choice.organization, email, userName: name, target };
  },
  errorComponent: () => (
    <AuthPage>
      <StatusCard screen="failed" />
    </AuthPage>
  ),
  component: JoinOrganizationPage,
});
