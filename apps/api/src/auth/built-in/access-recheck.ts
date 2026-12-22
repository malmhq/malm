import { and, eq } from 'drizzle-orm';
import {
  account,
  type AuthDatabase,
  type AuthTransaction,
  session,
  user,
} from './database/schema.ts';

/**
 * A provider link can remove access mid-request, so re-check after access exists, under a
 * share lock on the user row that the link holds for update.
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
