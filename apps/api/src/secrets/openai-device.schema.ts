import { z } from 'zod';

/** What OpenAI answers to Codex's device sign-in; every other field is ignored. */
export const userCodeResponseSchema = z.object({
  device_auth_id: z.string().min(1).max(8192),
  user_code: z.string().min(1).max(64),
  interval: z.coerce.number().int().positive().max(60),
  expires_at: z.iso.datetime({ offset: true }),
});

export const pendingSchema = z.object({ device_auth_id: z.string(), user_code: z.string() });

export const authorizationSchema = z.object({
  authorization_code: z.string().min(1).max(8192),
  code_verifier: z.string().min(1).max(8192),
});

/** The refresh token is never read. */
export const tokenResponseSchema = z.object({
  id_token: z.string().min(1).max(16_384),
  access_token: z.string().min(1).max(8192),
});

export const accessClaimsSchema = z.object({ exp: z.number().int().positive() });

export const idClaimsSchema = z.object({
  'https://api.openai.com/auth': z.object({
    chatgpt_account_id: z.string().min(1).max(256),
    chatgpt_plan_type: z.string().max(64).optional(),
  }),
});
