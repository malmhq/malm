import { z } from 'zod';

export const pendingInvitationsQuerySchema = z.object({ organizationId: z.string().min(1) });
