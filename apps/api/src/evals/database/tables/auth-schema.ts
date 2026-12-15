import { relations } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import {
  account,
  apikey,
  deviceCode,
  invitation,
  member,
  organization,
  rateLimit,
  session,
  user,
  verification,
} from './auth.ts';

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  members: many(member),
  invitations: many(invitation),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, { fields: [session.user_id], references: [user.id] }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, { fields: [account.user_id], references: [user.id] }),
}));

export const organizationRelations = relations(organization, ({ many }) => ({
  members: many(member),
  invitations: many(invitation),
}));

export const memberRelations = relations(member, ({ one }) => ({
  organization: one(organization, {
    fields: [member.organization_id],
    references: [organization.id],
  }),
  user: one(user, { fields: [member.user_id], references: [user.id] }),
}));

export const invitationRelations = relations(invitation, ({ one }) => ({
  organization: one(organization, {
    fields: [invitation.organization_id],
    references: [organization.id],
  }),
  user: one(user, { fields: [invitation.inviter_id], references: [user.id] }),
}));

/** Model keys Better Auth's Drizzle adapter looks up; relations are excluded. */
export const authTables = {
  user,
  session,
  account,
  verification,
  organization,
  member,
  invitation,
  deviceCode,
  apikey,
  rateLimit,
};

/** Relational schema for `drizzle(pool, { schema })`; sessions join `user` on read. */
export const authSchema = {
  ...authTables,
  userRelations,
  sessionRelations,
  accountRelations,
  organizationRelations,
  memberRelations,
  invitationRelations,
};

/** The auth pool's Drizzle database, shared by the instance and its helpers. */
export type AuthDatabase = NodePgDatabase<typeof authSchema>;

/** A transaction on the auth pool; helpers take either form. */
export type AuthTransaction = Parameters<Parameters<AuthDatabase['transaction']>[0]>[0];
