import { and, eq } from 'drizzle-orm';
import { ApiError, type ApiErrorCode } from '@malm/contracts';
import { type AuthDatabase, type AuthTransaction, member } from './database/schema.ts';

/** The stable answer for a signed-in user who belongs to no organization. */
export const ORG_NOT_SELECTED = 'ORG_NOT_SELECTED' satisfies ApiErrorCode;

type Database = AuthDatabase | AuthTransaction;

/** The role for one membership, or undefined when there is none. */
export const membershipRole = async (
  database: Database,
  userId: string,
  organizationId: string,
) => {
  const rows = await database
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.user_id, userId), eq(member.organization_id, organizationId)))
    .limit(1);
  return rows[0]?.role;
};

/**
 * Read on every check so removing a member ends access at once. The database is a
 * parameter so a caller in a transaction reuses its own connection.
 */
export const membershipExists = async (
  database: Database,
  userId: string,
  organizationId: string,
) => (await membershipRole(database, userId, organizationId)) !== undefined;

export const belongsToAnyOrganization = async (database: Database, userId: string) => {
  const rows = await database
    .select({ id: member.id })
    .from(member)
    .where(eq(member.user_id, userId))
    .limit(1);
  return rows.length > 0;
};

/**
 * A user with no membership anywhere gets the same stable answer every time,
 * and resolving a principal never creates an organization.
 */
export const noOrganization = () =>
  new ApiError({
    status: 403,
    code: ORG_NOT_SELECTED,
    message: 'You are not a member of any organization. Ask an admin for an invitation.',
  });

/**
 * Refuses an organization the user is not a member of, with the session
 * principal's answers, and otherwise answers the membership role it read.
 */
export const requireMembership = async (
  database: Database,
  userId: string,
  organizationId: string,
) => {
  const role = await membershipRole(database, userId, organizationId);
  if (role !== undefined) {
    return role;
  }
  if (!(await belongsToAnyOrganization(database, userId))) {
    throw noOrganization();
  }
  throw new ApiError({
    status: 403,
    code: 'ORG_MEMBERSHIP_REQUIRED',
    message: 'You are not a member of that organization.',
  });
};
