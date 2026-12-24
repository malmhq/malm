import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';
import { z } from 'zod';

import { reloadSessionContext } from '#/lib/active-organization';
import type { createAuthClient } from '#/lib/auth-client';
import { loadError } from '#/lib/error-message';

type AuthClient = ReturnType<typeof createAuthClient>;

export type Role = 'admin' | 'member';

export const roleLabels = { admin: 'Admin', member: 'Member' } as const;

/** Owners show as "Admin"; the API keeps the owner role and its rules. */
export const shownRole = (role: string): Role => (role === 'member' ? 'member' : 'admin');

// A member's list carries no id: an id is the invitation's link.
const pendingSchema = z.array(
  z.object({
    id: z.string().optional(),
    email: z.string(),
    role: z.string(),
    // The auth client turns ISO strings into dates.
    createdAt: z.coerce.date(),
  }),
);

export type PendingInvite = z.infer<typeof pendingSchema>[number];

const fetchMembers = async (authClient: AuthClient, organizationId: string) => {
  const [members, pending] = await Promise.all([
    authClient.organization.listMembers({ query: { organizationId } }),
    authClient.$fetch('/malm/organization/pending-invitations', { query: { organizationId } }),
  ]);
  const error = members.error ?? pending.error;
  if (error !== null || members.data === null) {
    throw loadError(error);
  }
  return { members: members.data.members, pending: pendingSchema.parse(pending.data) };
};

export type Member = Awaited<ReturnType<typeof fetchMembers>>['members'][number];

const membersKey = (organizationId: string) => ['settings-members', organizationId];

export const membersQuery = (authClient: AuthClient, organizationId: string) =>
  queryOptions({
    queryKey: membersKey(organizationId),
    queryFn: async () => await fetchMembers(authClient, organizationId),
  });

export const useMembers = (authClient: AuthClient, organizationId: string) =>
  useQuery(membersQuery(authClient, organizationId));

/** Accounts made with an emailed code have no name. */
export const displayName = ({ name, email }: { name: string; email: string }) =>
  name.trim() === '' ? email : name;

/** After a change: reads the lists again, and the viewer's own role, which may be what changed. */
export const useRefreshMembers = (organizationId: string) => {
  const queryClient = useQueryClient();
  const router = useRouter();
  return useCallback(async () => {
    await reloadSessionContext(router);
    await queryClient.invalidateQueries({ queryKey: membersKey(organizationId) });
  }, [queryClient, router, organizationId]);
};
