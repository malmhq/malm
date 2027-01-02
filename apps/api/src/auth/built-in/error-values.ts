import { DrizzleQueryError } from 'drizzle-orm';
import { DatabaseError } from 'pg';
import { withoutValues } from '../../observability/query-values.ts';

/** Removes query values from an error and its causes, for a library that prints the whole object. */
export const removeErrorValues = (error: unknown): void => {
  if (!(error instanceof Error)) {
    return;
  }
  error.message = withoutValues(error.message);
  error.stack = withoutValues(error.stack ?? '');
  if (error instanceof DrizzleQueryError) {
    error.params = [];
  }
  if (error instanceof DatabaseError) {
    error.detail = undefined;
  }
  removeErrorValues(error.cause);
};
