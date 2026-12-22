import { createFileRoute, getRouteApi, Outlet } from '@tanstack/react-router';

import { organizationLogoUrl } from '#/components/settings/organization-logo';
import { SettingsShell } from '#/components/settings/settings-shell';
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
  // Every tab reads this: admins and owners manage, members get "View only". Cloud shows Billing.
  beforeLoad: async ({ context }) => {
    const { data, error } = await context.authClient.organization.getActiveMemberRole();
    if (error !== null) {
      throw new Error(error.message);
    }
    const { billing } = await context.queryClient.query({
      ...authOptionsQuery(context.api),
      staleTime: 'static',
    });
    return { canManage: data.role !== 'member', billingTab: billing };
  },
  errorComponent: () => (
    <div className="p-8 text-sm text-muted-foreground">Settings could not be loaded.</div>
  ),
  component: SettingsLayout,
});
