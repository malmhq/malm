import { z } from 'zod';

import type { createAuthClient } from '#/lib/auth-client';

const sessionSchema = z.object({ activeOrganizationId: z.string() });

/** The signed-in member's active organization, from the Better Auth session. */
export const getActiveOrganizationId = async (
  authClient: ReturnType<typeof createAuthClient>,
): Promise<string> => {
  const { data } = await authClient.getSession();
  return sessionSchema.parse(data?.session).activeOrganizationId;
};
