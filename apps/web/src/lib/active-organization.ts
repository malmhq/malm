import { queryOptions } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';

import { readSession } from '#/lib/auth-client';
import type { createAuthClient } from '#/lib/auth-client';
import { loadError } from '#/lib/error-message';

/**
 * The session's active organization, or the user's first one made active, as the members page
 * does. Null when the user belongs to no organization.
 */
export const resolveActiveOrganization = async (
  authClient: ReturnType<typeof createAuthClient>,
  activeOrganizationId: string | null | undefined,
) => {
  const { data: organizations, error } = await authClient.organization.list();
  if (error !== null) {
    throw loadError(error);
  }
  const organization =
    organizations.find(({ id }) => id === activeOrganizationId) ?? organizations[0];
  if (organization === undefined) {
    return null;
  }
  if (organization.id !== activeOrganizationId) {
    await authClient.organization.setActive({ organizationId: organization.id });
  }
  return organization;
};

const sessionContextKey = ['session-context'];

/** What the signed-in screens' query throws when nobody is signed in, so that is never cached. */
export const signedOut = new Error('Signed out.');

/** The user and the active organization, read once and then refreshed behind the screen. */
export const sessionContextQuery = (authClient: ReturnType<typeof createAuthClient>) =>
  queryOptions({
    queryKey: sessionContextKey,
    retry: false,
    queryFn: async () => {
      const session = await readSession(authClient);
      if (session === null) {
        throw signedOut;
      }
      const organization = await resolveActiveOrganization(
        authClient,
        session.session.activeOrganizationId,
      );
      return { user: session.user, organization };
    },
  });

const memberRoleKey = ['member-role'];

/** The viewer's role in the organization, cached as the session context is. */
export const memberRoleQuery = (
  authClient: ReturnType<typeof createAuthClient>,
  organizationId: string,
) =>
  queryOptions({
    queryKey: [...memberRoleKey, organizationId],
    queryFn: async () => {
      const { data, error } = await authClient.organization.getActiveMemberRole({
        query: { organizationId },
      });
      if (error !== null) {
        throw loadError(error);
      }
      return data.role;
    },
  });

export const hasSessionContext = (queryClient: QueryClient) =>
  queryClient.getQueryData(sessionContextKey) !== undefined;

/** After signing in as someone, or leaving: the next screen reads the session and role again. */
export const forgetSessionContext = (queryClient: QueryClient) => {
  queryClient.removeQueries({ queryKey: sessionContextKey });
  queryClient.removeQueries({ queryKey: memberRoleKey });
};

/** After a change to the organization: waits for the new one before the screen shows again. */
export const reloadSessionContext = async (router: {
  options: { context: { queryClient: QueryClient } };
  invalidate: () => Promise<void>;
}) => {
  forgetSessionContext(router.options.context.queryClient);
  await router.invalidate();
};
