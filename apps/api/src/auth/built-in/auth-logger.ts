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

const writerFor = (level: string) => {
  if (level === 'error') {
    return console.error;
  }
  return level === 'warn' ? console.warn : console.log;
};

/**
 * Better Auth logs a failed query with the whole error, and the error carries
 * the query parameters: provider tokens, password hashes, emails. Only the
 * message and the code of an error, and the first line of plain text, reach the
 * log; Better Auth also logs `error.message` as plain text.
 */
export const authLogger: NonNullable<BetterAuthOptions['logger']> = {
  log: (level, message, ...args) => {
    const write = writerFor(level);
    write(
      `${new Date().toISOString()} ${level.toUpperCase()} [Better Auth]: ${firstLine(message)}`,
      ...args.map(summarize),
    );
  },
};
