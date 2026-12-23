import { z } from 'zod';

const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    hint: z.string().optional(),
    retryable: z.boolean().optional(),
  }),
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

/** A refused request throws what the server explained; after the call the result has its data. */
export const assertOk: <Result extends { error?: object; response: Response }>(
  result: Result,
  explain?: (error: object) => string,
) => asserts result is Extract<Result, { error?: never }> = (
  { error, response },
  explain = errorMessage,
) => {
  if (!response.ok) {
    throw new Error(explain(error ?? {}));
  }
};

/** The server's own sentence alone, where there is room for one short line. */
export const shortErrorMessage = (error: object) =>
  apiErrorSchema.safeParse(error).data?.error.message ?? errorMessage(error);

/** Two more tries, unless the server says the request would fail again. */
export const shouldRetry = (failures: number, error: Error) =>
  failures < 2 && apiErrorSchema.safeParse(error).data?.error.retryable !== false;
