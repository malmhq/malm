import { z } from 'zod';

/** What this server offers the web app: social providers, email codes when it has mail, and billing. */
export const authOptionsSchema = z
  .object({
    providers: z.array(z.enum(['google', 'github'])),
    emailCode: z.boolean(),
    /** Cloud only: whether the web app shows the Billing tab. */
    billing: z.boolean(),
  })
  .strict();
export type AuthOptions = z.infer<typeof authOptionsSchema>;
