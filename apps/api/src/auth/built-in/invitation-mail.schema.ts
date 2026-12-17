import { z } from 'zod';

/** What Better Auth hands `sendInvitationEmail`; only the fields the email needs. */
export const invitationEmailDataSchema = z.object({
  id: z.string(),
  email: z.string(),
  organization: z.object({ name: z.string() }),
  inviter: z.object({ user: z.object({ name: z.string() }) }),
});

/** The `invite-member` response: the invitation, whatever else Better Auth adds. */
export const createdInvitationSchema = z.looseObject({ id: z.string() });
