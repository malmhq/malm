import { sql } from 'drizzle-orm';
import { APIError } from 'better-auth/api';
import type { Database } from '../../database/connection.ts';

/** The auth pool's execute surface; the Drizzle schema generic does not matter here. */
type LockoutDatabase = Pick<Database, 'execute'>;

/** The public error code for a locked email; the operator CLI unlocks it by email. */
export const ACCOUNT_LOCKED = 'ACCOUNT_LOCKED';
/** Failures allowed for one email and client address before that pair locks. */
export const maxSignInFailures = 5;
/** Failures allowed for one email across every client address before the account locks. */
export const maxAccountSignInFailures = 50;

/** One normalized value identifies an account everywhere, so case and padding cannot split it. */
export const normalizeAccountEmail = (email: string) => email.trim().toLowerCase();

/**
 * Key for one (email, IP) pair in the legacy `normalized_email` column; the newline keeps
 * pairs from aliasing, and old email-only keys match nothing.
 */
export const lockoutKey = (email: string, clientIp: string) =>
  `${normalizeAccountEmail(email)}\n${clientIp}`;

/**
 * Key for the account-wide counter: the email and newline with no address, so
 * `unlockAccount` and `pruneStaleLockouts` handle both kinds of row.
 */
export const accountLockoutKey = (email: string) => `${normalizeAccountEmail(email)}\n`;

const lockedError = (until: Date) =>
  new APIError('LOCKED', {
    code: ACCOUNT_LOCKED,
    message: `Too many failed sign-in attempts. Try again after ${until.toISOString()}.`,
  });

/**
 * One row-locking upsert claims a password check, so concurrent requests are counted one
 * by one; 423 when locked. A window ends 15 minutes after the last claim.
 */
const claimLockout = async (database: LockoutDatabase, key: string, maxFailures: number) => {
  const result = await database.execute<{ locked_until: Date | string | null }>(sql`
    INSERT INTO auth.account_lockout AS lockout (normalized_email, failed_attempts, last_failure_at, locked_until)
    VALUES (${key}, 1, now(), NULL)
    ON CONFLICT (normalized_email) DO UPDATE SET
      failed_attempts = CASE
        WHEN lockout.locked_until > now() THEN lockout.failed_attempts
        WHEN lockout.locked_until IS NOT NULL OR lockout.last_failure_at < now() - interval '15 minutes' THEN 1
        WHEN lockout.failed_attempts >= ${maxFailures} THEN lockout.failed_attempts
        ELSE lockout.failed_attempts + 1
      END,
      last_failure_at = CASE WHEN lockout.locked_until > now() THEN lockout.last_failure_at ELSE now() END,
      locked_until = CASE
        WHEN lockout.locked_until > now() THEN lockout.locked_until
        WHEN lockout.locked_until IS NOT NULL OR lockout.last_failure_at < now() - interval '15 minutes' THEN NULL
        WHEN lockout.failed_attempts >= ${maxFailures} THEN now() + interval '15 minutes'
        ELSE NULL
      END
    RETURNING locked_until
  `);
  const until = result.rows[0]?.locked_until;
  if (until !== null && until !== undefined) {
    throw lockedError(new Date(until));
  }
};

/**
 * The pair claim runs first so an attempt refused by a locked address does not spend the
 * account-wide budget; 423 when either is locked.
 */
export const claimSignInAttempt = async (
  database: LockoutDatabase,
  email: string,
  clientIp: string,
) => {
  await claimLockout(database, lockoutKey(email, clientIp), maxSignInFailures);
  await claimLockout(database, accountLockoutKey(email), maxAccountSignInFailures);
};

/** Starts each lock as soon as the last claimed check fails, instead of at the next attempt. */
export const recordSignInFailure = async (
  database: LockoutDatabase,
  email: string,
  clientIp: string,
) => {
  await database.execute(
    sql`UPDATE auth.account_lockout SET locked_until = now() + interval '15 minutes' WHERE ((normalized_email = ${lockoutKey(email, clientIp)} AND failed_attempts >= ${maxSignInFailures}) OR (normalized_email = ${accountLockoutKey(email)} AND failed_attempts >= ${maxAccountSignInFailures})) AND locked_until IS NULL`,
  );
};

/** Returns a claim whose request ended without a password verdict (for example a 400), so it does not count. */
export const releaseSignInAttempt = async (
  database: LockoutDatabase,
  email: string,
  clientIp: string,
) => {
  await database.execute(
    sql`UPDATE auth.account_lockout SET failed_attempts = failed_attempts - 1 WHERE normalized_email IN (${lockoutKey(email, clientIp)}, ${accountLockoutKey(email)}) AND failed_attempts > 0 AND locked_until IS NULL`,
  );
};

/**
 * Deletes rows whose window and lock have both ended, so failures for random
 * emails cannot grow the table without bound.
 */
export const pruneStaleLockouts = async (database: LockoutDatabase) => {
  await database.execute(
    sql`DELETE FROM auth.account_lockout WHERE last_failure_at < now() - interval '15 minutes' AND (locked_until IS NULL OR locked_until <= now())`,
  );
};

/**
 * A successful sign-in clears only its own pair; other addresses and the account-wide
 * counter keep counting.
 */
export const resetSignInFailures = async (
  database: LockoutDatabase,
  email: string,
  clientIp: string,
) => {
  await database.execute(
    sql`DELETE FROM auth.account_lockout WHERE normalized_email = ${lockoutKey(email, clientIp)}`,
  );
};

/**
 * Clears every failure state for an email, including pre-keying email-only rows; a
 * successful sign-in resets only its own pair.
 */
export const unlockAccount = async (database: LockoutDatabase, email: string) => {
  const normalized = normalizeAccountEmail(email);
  await database.execute(
    sql`DELETE FROM auth.account_lockout WHERE normalized_email = ${normalized} OR starts_with(normalized_email, ${accountLockoutKey(email)})`,
  );
};
