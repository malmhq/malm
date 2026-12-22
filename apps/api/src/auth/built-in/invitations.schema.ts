import { z } from 'zod';

export const pendingInvitationsQuerySchema = z.object({ organizationId: z.uuid() });

/** Better Auth's get-invitation answer, read for the inviter's id. */
export const fetchedInvitationSchema = z.looseObject({ inviterId: z.string() });
