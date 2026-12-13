import { z } from 'zod';

/** The fields of Codex's `auth.json` a ChatGPT login needs; the refresh token is never read. */
export const hostAuthSchema = z.looseObject({
  auth_mode: z.literal('chatgpt'),
  tokens: z.looseObject({ access_token: z.string().min(1), account_id: z.string().min(1) }),
});

export const accessClaimsSchema = z.looseObject({
  exp: z.number().int(),
  'https://api.openai.com/auth': z
    .looseObject({ chatgpt_plan_type: z.string().optional() })
    .optional(),
});
