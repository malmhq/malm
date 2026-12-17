import type { BetterAuthOptions } from 'better-auth';
import { errorCode } from '@malm/os-compat';
import { errorSchema, plainSchema } from './auth-logger.schema.ts';

/** The first line of a database error: Drizzle appends the query parameters, which hold tokens and emails, after it. */
const summarizeError = (error: Error): string => {
  const code = errorCode(error);
  const cause = error.cause === undefined ? '' : ` <- ${String(summarize(error.cause))}`;
  return `${error.name}${code ? ` [${code}]` : ''}: ${error.message.split('\n')[0] ?? ''}${cause}`;
};

const summarize = (value: unknown): unknown => {
  const error = errorSchema.safeParse(value);
  return error.success
    ? summarizeError(error.data)
    : (plainSchema.safeParse(value).data ?? '[omitted]');
};

/**
 * Better Auth logs a failed query with the whole error, and the error carries
 * the query parameters: provider tokens, password hashes, emails. Only the
 * message and the code of an error, and plain text, reach the log.
 */
export const authLogger: NonNullable<BetterAuthOptions['logger']> = {
  log: (level, message, ...args) => {
    const write = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    write(
      `${new Date().toISOString()} ${level.toUpperCase()} [Better Auth]: ${message}`,
      ...args.map(summarize),
    );
  },
};
