import { z } from 'zod';

/** What OpenCode Console answers to the device sign-in; every other field is ignored. */
export const deviceCodeResponseSchema = z.object({
  device_code: z.string().min(1).max(8192),
  user_code: z.string().min(1).max(64),
  verification_uri_complete: z.string().min(1).max(2048),
  expires_in: z.number().int().positive(),
  interval: z.number().int().positive().max(60),
});

/** An access token, or why there is none yet. The refresh token is never read. */
export const deviceTokenResponseSchema = z.union([
  z.object({
    access_token: z.string().min(1).max(8192),
    expires_in: z.number().int().positive(),
    org_id: z.string().min(1).max(256).nullish(),
  }),
  z.object({ error: z.string() }),
]);

export const opencodeOrganizationsSchema = z.array(
  z.object({ id: z.string().min(1).max(256), name: z.string() }),
);
