import { z } from 'zod';

import type { createAuthClient } from '#/lib/auth-client';
import { loadError } from '#/lib/error-message';

const NONE = 'none';
/** Joining was turned off meanwhile, so the server just made the person their own. */
const CREATED = 'created';
const INVITATION = 'invitation';
const CHOICE = 'choice';

const domainChoiceSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal(NONE) }),
  z.object({ status: z.literal(CREATED) }),
  z.object({ status: z.literal(INVITATION), invitationId: z.string() }),
  z.object({
    status: z.literal(CHOICE),
    organization: z.object({ name: z.string(), domain: z.string(), memberCount: z.number() }),
  }),
]);

/** Whether the signed-in person still has to choose an organization; the server decides. */
export const readDomainChoice = async (authClient: ReturnType<typeof createAuthClient>) => {
  const { data, error } = await authClient.$fetch('/malm/domain-choice', { method: 'POST' });
  if (error !== null) {
    throw loadError(error);
  }
  return domainChoiceSchema.parse(data);
};
