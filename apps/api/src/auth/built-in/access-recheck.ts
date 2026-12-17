import { and, eq } from 'drizzle-orm';
import {
  account,
  type AuthDatabase,
  type AuthTransaction,
  session,
  user,
} from './database/schema.ts';

/**
 * A provider link can take an account's password and logins away while a request
 * that passed its check is still running. So a request that creates access asks
 * again, once the access exists, whether what authorized it is still there. The
 * answer is read after taking a share lock on the user row; the link holds that
 * row for update, so the answer is never read halfway through it. Whichever
 * finishes second sees the other: the link removes access made before it, and
 * this check refuses access made after it.
 */
export const stillAuthorized = (
  database: AuthDatabase,
  userId: string,
  exists: (tx: AuthTransaction) => Promise<boolean>,
) =>
  database.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for('share');
    return exists(tx);
  });

/** The password a request verified is still there. */
export const credentialExists = async (tx: AuthTransaction, userId: string) => {
  const [row] = await tx
    .select({ id: account.id })
    .from(account)
    .where(and(eq(account.user_id, userId), eq(account.provider_id, 'credential')))
    .limit(1);
  return row !== undefined;
};

/** The login a request presented is still there. */
export const sessionExists = async (tx: AuthTransaction, sessionId: string) => {
  const [row] = await tx
    .select({ id: session.id })
    .from(session)
    .where(eq(session.id, sessionId))
    .limit(1);
  return row !== undefined;
};

/** Whether the account's email is verified; the provider link flips it from false to true. */
export const emailVerified = async (database: AuthDatabase | AuthTransaction, userId: string) => {
  const [row] = await database
    .select({ verified: user.email_verified })
    .from(user)
    .where(eq(user.id, userId))
    .limit(1);
  return row?.verified === true;
};
