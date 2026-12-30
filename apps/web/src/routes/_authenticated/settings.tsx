import { createFileRoute, getRouteApi, Outlet } from '@tanstack/react-router';

import { organizationLogoUrl } from '#/components/settings/organization-logo';
import { SettingsShell } from '#/components/settings/settings-shell';
import { memberRoleQuery } from '#/lib/active-organization';
import { authOptionsQuery } from '#/lib/auth-options-query';

const routeApi = getRouteApi('/_authenticated/settings');

const SettingsLayout = () => {
  const { organizationId, organizationName, organizationLogo, apiAddress, billingTab } =
    routeApi.useRouteContext();
  return (
    <SettingsShell
      organizationId={organizationId}
      organizationName={organizationName}
      logoUrl={organizationLogoUrl(apiAddress, organizationId, organizationLogo)}
      billingTab={billingTab}
    >
      <Outlet />
    </SettingsShell>
  );
};

export const Route = createFileRoute('/_authenticated/settings')({
  // Every tab reads this: admins and owners manage, members get "View only".
  beforeLoad: async ({ context }) => {
    // As the session context: read once, then refreshed behind the screen.
    const options = memberRoleQuery(context.authClient, context.organizationId);
    let role = context.queryClient.getQueryData(options.queryKey);
    if (role === undefined) {
      role = await context.queryClient.query(options);
    } else {
      void context.queryClient.refetchQueries({ queryKey: options.queryKey });
    }
    const { billing } = await context.queryClient.query({
      ...authOptionsQuery(context.api),
      staleTime: 'static',
    });
    const billingTab = billing && import.meta.env.VITE_BILLING_TAB === '1';
    return { canManage: role !== 'member', billingTab };
  },
  component: SettingsLayout,
});
