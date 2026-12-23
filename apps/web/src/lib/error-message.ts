import { z } from 'zod';

export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    hint: z.string().optional(),
    retryable: z.boolean().optional(),
  }),
});

/** The server's own sentence; its code goes to the console. A network failure gets a plain line. */
export const errorMessage = (error: object) => {
  if (error instanceof Error) {
    return error.message;
  }
  const parsed = apiErrorSchema.safeParse(error);
  if (!parsed.success) {
    return 'Could not reach Malm. Check your connection and reload.';
  }
  console.error(error);
  return parsed.data.error.message;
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

/** Two more tries, unless the server says the request would fail again. */
export const shouldRetry = (failures: number, error: Error) =>
  failures < 2 && apiErrorSchema.safeParse(error).data?.error.retryable !== false;

const causeSchema = z.object({ code: z.string().optional(), message: z.string().optional() });

/** Whatever a read or a render can throw: an API error body is a plain object. */
export type Thrown = Error | object | string | null | undefined;

const name = 'LoadError';

/** A read that failed: the server refused or could not be reached. Any other thrown Error is a crash. */
export const loadError = (cause: Thrown) =>
  Object.assign(
    new Error(causeSchema.safeParse(cause).data?.message ?? 'Could not load.', { cause }),
    { name },
  );

export const isLoadError = (error: Thrown): error is Error =>
  error instanceof Error && error.name === name;

export const loadErrorCode = (error: Error) => causeSchema.safeParse(error.cause).data?.code;

/** For `console.error`: what the server said, not the wrapper around it. */
export const logError = (error: Thrown) => {
  console.error(isLoadError(error) ? error.cause : error);
};

/** `fetch`, with a request that never got an answer told apart from a crash. */
export const loadFetch: typeof fetch = async (input, init) => {
  try {
    return await fetch(input, init);
  } catch (error) {
    throw loadError(error instanceof Error ? error : String(error));
  }
};
