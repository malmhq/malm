import type { BetterAuthOptions } from 'better-auth';
import { errorCode } from '@malm/os-compat';
import { errorSchema, plainSchema } from './auth-logger.schema.ts';

const firstLine = (text: string) => text.split('\n')[0] ?? '';

/** The first line of a database error: Drizzle appends the query parameters, which hold tokens and emails, after it. */
const summarizeError = (error: Error): string => {
  const code = errorCode(error);
  const cause = error.cause === undefined ? '' : ` <- ${String(summarize(error.cause))}`;
  return `${error.name}${code ? ` [${code}]` : ''}: ${firstLine(error.message)}${cause}`;
};

const summarize = (value: unknown): unknown => {
  const error = errorSchema.safeParse(value);
  if (error.success) {
    return summarizeError(error.data);
  }
  const plain = plainSchema.safeParse(value).data;
  return typeof plain === 'string' ? firstLine(plain) : (plain ?? '[omitted]');
};

/**
 * A failed query's error carries its parameters (tokens, hashes, emails), so only the
 * message, code and first plain-text line reach the log.
 */
export const authLogger: NonNullable<BetterAuthOptions['logger']> = {
  log: (level, message, ...args) => {
    const write = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
    write(
      `${new Date().toISOString()} ${level.toUpperCase()} [Better Auth]: ${firstLine(message)}`,
      ...args.map(summarize),
    );
  },
};
