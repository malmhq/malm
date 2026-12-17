import { z } from 'zod';

/** The login the CLI uploads: access token and account id, and never a refresh token. */
export const chatgptPlanLoginSchema = z.object({
  tokens: z.object({
    access_token: z.string().min(1),
    account_id: z.string().min(1),
    refresh_token: z.literal(''),
  }),
});
