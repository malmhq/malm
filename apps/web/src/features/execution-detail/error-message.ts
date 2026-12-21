import { z } from 'zod';

const apiErrorSchema = z.object({
  error: z.object({ message: z.string(), hint: z.string().optional() }),
});

/** An API error body carries a message and a hint; anything else (a network failure) gets a plain line. */
export const errorMessage = (error: unknown) => {
  const parsed = apiErrorSchema.safeParse(error);
  return parsed.success
    ? [parsed.data.error.message, parsed.data.error.hint].filter(Boolean).join(' ')
    : 'Could not reach Malm. Check your connection and reload.';
};
