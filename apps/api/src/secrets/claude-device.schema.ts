import { z } from 'zod';

/** RFC 8628 section 3.2; every other field is ignored. */
export const deviceAuthorizationSchema = z.object({
  device_code: z.string().min(1).max(8192),
  user_code: z.string().min(1).max(64),
  verification_uri: z.string().min(1).max(2048),
  verification_uri_complete: z.string().min(1).max(2048).optional(),
  expires_in: z.number().int().positive(),
  interval: z.number().int().positive().max(60).default(5),
});

/** An access token, or why there is none yet (RFC 8628 section 3.5). A refresh token is never read. */
export const tokenResponseSchema = z.union([
  z.object({
    access_token: z.string().min(1).max(8192),
    expires_in: z.number().int().positive().optional(),
  }),
  z.object({ error: z.string() }),
]);
