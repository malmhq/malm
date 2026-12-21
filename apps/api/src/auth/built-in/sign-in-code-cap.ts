import { sql } from 'drizzle-orm';
import { APIError } from 'better-auth/api';
import { newId } from '@malm/contracts';
import type { Database } from '../../database/connection.ts';
import { normalizeAccountEmail } from './lockout.ts';

/** The public error code for an email that asked for too many sign-in codes. */
export const SIGN_IN_CODE_LIMIT = 'SIGN_IN_CODE_LIMIT';
const maxCodesPerHour = 5;
const windowMs = 60 * 60 * 1000;

/**
 * Counts one sign-in code email for one address in Better Auth's `rate_limit` table, or refuses
 * with 429. Better Auth 1.7.29's limiter (api/rate-limiter/index.mjs) keys only by client IP and
 * path (`createRateLimitKey(ip, path)`), so it cannot cap by email. Like that limiter, the window
 * ends one hour after the latest counted request. The upsert row-locks the key, so concurrent
 * requests are counted one by one.
 */
export const claimSignInCode = async (database: Pick<Database, 'execute'>, email: string) => {
  const key = `sign-in-code\n${normalizeAccountEmail(email)}`;
  const now = Date.now();
  const claimed = await database.execute(sql`
    INSERT INTO auth.rate_limit AS limiter (id, key, count, last_request)
    VALUES (${newId()}, ${key}, 1, ${now})
    ON CONFLICT (key) DO UPDATE SET
      count = CASE WHEN ${now} - limiter.last_request >= ${windowMs} THEN 1 ELSE limiter.count + 1 END,
      last_request = ${now}
    WHERE limiter.count < ${maxCodesPerHour} OR ${now} - limiter.last_request >= ${windowMs}
    RETURNING 1
  `);
  if (claimed.rows.length > 0) {
    return;
  }
  const refused = await database.execute<{ last_request: string }>(
    sql`SELECT last_request FROM auth.rate_limit WHERE key = ${key}`,
  );
  const retryAt = new Date(Number(refused.rows[0]?.last_request ?? now) + windowMs);
  throw new APIError('TOO_MANY_REQUESTS', {
    code: SIGN_IN_CODE_LIMIT,
    message: `Too many sign-in codes were requested for this email. Try again after ${retryAt.toISOString()}.`,
  });
};
