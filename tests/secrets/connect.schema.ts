import { z } from 'zod';

/** What the fake browser opener recorded. */
export const openedSchema = z.object({
  args: z.tuple([z.string()]),
  mode: z.number(),
  page: z.string(),
});
