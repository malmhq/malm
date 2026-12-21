import { z } from 'zod';

/** What this server offers on its sign-in screen: social providers, and email codes when it has mail. */
export const authOptionsSchema = z
  .object({
    providers: z.array(z.enum(['google', 'github'])),
    emailCode: z.boolean(),
  })
  .strict();
export type AuthOptions = z.infer<typeof authOptionsSchema>;
