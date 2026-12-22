import { z } from 'zod';

const apiErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), hint: z.string().optional() }),
});

/** An API error body carries a code, a message and a hint; anything else (a network failure) gets a plain line. */
export const errorMessage = (error: object) => {
  if (error instanceof Error) {
    return error.message;
  }
  const parsed = apiErrorSchema.safeParse(error);
  if (!parsed.success) {
    return 'Could not reach Malm. Check your connection and reload.';
  }
  const { code, message, hint } = parsed.data.error;
  return [message, hint, `(${code})`].filter(Boolean).join(' ');
};
