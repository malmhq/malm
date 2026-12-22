import type { createAuthClient } from '#/lib/auth-client';

/**
 * The session's active organization, or the user's first one made active, as the members page
 * does. Null when the user belongs to no organization.
 */
export const resolveActiveOrganization = async (
  authClient: ReturnType<typeof createAuthClient>,
  activeOrganizationId: string | null | undefined,
) => {
  const { data: organizations } = await authClient.organization.list();
  const organization =
    organizations?.find(({ id }) => id === activeOrganizationId) ?? organizations?.[0];
  if (organization === undefined) {
    return null;
  }
  if (organization.id !== activeOrganizationId) {
    await authClient.organization.setActive({ organizationId: organization.id });
  }
  return organization;
};
