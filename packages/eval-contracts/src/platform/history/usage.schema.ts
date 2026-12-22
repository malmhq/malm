import { z } from 'zod';

/** What the organization used in the current calendar month, in UTC. */
export const usageSchema = z.strictObject({
  trials_this_month: z.number().int().nonnegative(),
});
