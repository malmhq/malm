import { AsyncLocalStorage } from 'node:async_hooks';
import { authLogger } from './auth-logger.ts';
import { removeErrorValues } from './error-values.ts';

/** The message of the refusal raised by `auth.keep_one_owner()` (migration 0024). */
const LAST_OWNER = 'LAST_OWNER';

const refused = new AsyncLocalStorage<{ lastOwner: boolean }>();

const isLastOwnerRefusal = (error: unknown): boolean =>
  error instanceof Error && (error.message === LAST_OWNER || isLastOwnerRefusal(error.cause));

/**
 * Better Auth answers a database error with an empty 500. This is its `onAPIError.onError`: it notes
 * the trigger's refusal for `answerLastOwner` and logs any other error as Better Auth would. Its
 * router prints the same error object afterwards, so the query values leave it here.
 */
export const noteLastOwner = (error: unknown) => {
  removeErrorValues(error);
  const request = refused.getStore();
  if (request && isLastOwnerRefusal(error)) {
    request.lastOwner = true;
    return;
  }
  authLogger.log?.('error', 'Request failed', error);
};

/** Runs one auth request; a refusal to leave the organization without an owner becomes a 409. */
export const answerLastOwner = async (handle: () => Promise<Response>): Promise<Response> => {
  const request = { lastOwner: false };
  const response = await refused.run(request, handle);
  return request.lastOwner
    ? Response.json(
        { code: LAST_OWNER, message: 'An organization must keep at least one owner.' },
        { status: 409 },
      )
    : response;
};

/** The Better Auth options that log failures and note the refusal. */
export const errorHandling = { logger: authLogger, onAPIError: { onError: noteLastOwner } };
