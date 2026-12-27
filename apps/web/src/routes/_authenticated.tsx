import { createFileRoute, getRouteApi, Outlet, redirect } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { AppNavigation } from '#/components/app-navigation';
import { organizationLogoUrl } from '#/components/settings/organization-logo';
import { forgetSessionContext, sessionContextQuery, signedOut } from '#/lib/active-organization';
import { readDomainChoice } from '#/features/join-organization/domain-choice';

const routeApi = getRouteApi('/_authenticated');

const AuthenticatedLayout = () => {
  const {
    authClient,
    queryClient,
    apiAddress,
    organizationId,
    organizationName,
    organizationLogo,
    userName,
    userEmail,
  } = routeApi.useRouteContext();
  const navigate = routeApi.useNavigate();
  const [signOutError, setSignOutError] = useState<string>();
  const runSignOut = useCallback(async () => {
    const { error } = await authClient.signOut();
    if (error !== null) {
      console.error(error);
      setSignOutError('Could not sign out.');
      return;
    }
    queryClient.clear();
    await navigate({ to: '/sign-in' });
  }, [authClient, queryClient, navigate]);
  const signOut = useCallback(() => {
    void runSignOut();
  }, [runSignOut]);
  return (
    <div className="flex min-h-screen flex-col bg-muted-subtle md:h-screen md:flex-row dark:bg-muted">
      <AppNavigation
        organizationName={organizationName}
        logoUrl={organizationLogoUrl(apiAddress, organizationId, organizationLogo)}
        userName={userName}
        userEmail={userEmail}
        onSignOut={signOut}
      />
      <main className="app-panel relative min-w-0 flex-1 bg-background md:m-2 md:ml-0 md:overflow-y-auto md:rounded-inset">
        {signOutError === undefined ? null : <p role="alert">{signOutError}</p>}
        <Outlet />
      </main>
    </div>
  );
};

export const Route = createFileRoute('/_authenticated')({
  // The context every signed-in screen reads: the active organization and the user.
  beforeLoad: async ({ context, location }) => {
    // Read once, then refreshed behind the screen: a tab click does not wait for it. The API
    // checks the session on every call, so this is only what the screens show.
    const options = sessionContextQuery(context.authClient);
    const cached = context.queryClient.getQueryData(options.queryKey);
    if (cached !== undefined) {
      void context.queryClient.refetchQueries({ queryKey: options.queryKey });
    }
    let read = cached;
    try {
      read ??= await context.queryClient.query(options);
    } catch (error) {
      if (error === signedOut) {
        throw redirect({ to: '/sign-in', search: { redirect: location.href } });
      }
      throw error;
    }
    const { user, organization } = read;
    if (organization === null) {
      // Not cached: the next screen must see the organization they choose.
      forgetSessionContext(context.queryClient);
      const choice = await readDomainChoice(context.authClient);
      if (choice.status !== 'none') {
        throw redirect({ to: '/join-organization', search: { redirect: location.href } });
      }
      // The API's members page has the create-organization form; a full page load, not a route.
      throw redirect({ href: `${context.apiAddress}/members` });
    }
    return {
      organizationId: organization.id,
      organizationName: organization.name,
      // The server's object key: only its presence and changes matter here.
      organizationLogo: organization.logo ?? undefined,
      organizationDomain: organization.domain ?? undefined,
      organizationDomainJoin: organization.domainJoin === true,
      userName: user.name,
      userEmail: user.email,
    };
  },
  component: AuthenticatedLayout,
});
