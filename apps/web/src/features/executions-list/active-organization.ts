import { z } from 'zod';

import type { createAuthClient } from '#/lib/auth-client';

const sessionSchema = z.object({
  session: z.object({ activeOrganizationId: z.string() }),
});

/** The organization the Better Auth session is working in, which the API's `orgId` path expects. */
export const getActiveOrganizationId = async (authClient: ReturnType<typeof createAuthClient>) => {
  const { data } = await authClient.getSession();
  return sessionSchema.parse(data).session.activeOrganizationId;
};
