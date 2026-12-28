import { z } from 'zod';

/** What the operator command `sign-in-token` answers. */
export const mintedSchema = z.object({
  ok: z.literal(true),
  output: z.object({ token: z.string(), expiresInSeconds: z.literal(120) }),
});
