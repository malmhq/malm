import { and, desc, eq, gt, lt, sql } from 'drizzle-orm';
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  sessionMiddleware,
} from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';
import { type AuthDatabase, invitation, user } from './database/schema.ts';
import { fetchedInvitationSchema, pendingInvitationsQuerySchema } from './invitations.schema.ts';
import { membershipRole } from './membership.ts';

/**
 * Leaves one working link per organization and email: the newest. Better Auth
 * cancels only the earlier invitation it sees, so two simultaneous invitations
 * both survive. Each creator runs this after its own insert; whichever runs
 * last sees both rows, so the older one always ends up canceled. UUID v7 ids
 * sort by creation time.
 */
export const cancelSupersededInvitations = async (
  database: AuthDatabase,
  organizationId: string,
  email: string,
) => {
  const pending = and(
    eq(invitation.organization_id, organizationId),
    eq(invitation.email, email),
    eq(invitation.status, 'pending'),
  );
  await database
    .update(invitation)
    .set({ status: 'canceled' })
    .where(
      and(
        pending,
        lt(
          invitation.id,
          sql`(select ${invitation.id} from ${invitation} where ${pending} order by ${invitation.id} desc limit 1)`,
        ),
      ),
    );
};

/** Only a pending invitation can be canceled; an accepted one leaves a member behind. */
export const assertCancelable = (current: { status: string }) => {
  if (current.status !== 'pending') {
    throw new APIError('BAD_REQUEST', {
      message: `Only a pending invitation can be canceled. This one is ${current.status}.`,
      code: 'INVITATION_NOT_PENDING',
    });
  }
};

/**
 * The page's list: pending, unexpired, newest first, with no row cap. Better
 * Auth's own list returns an unordered first 100 rows of every status, and
 * refuses members.
 */
export const pendingInvitations = ({ database }: { database: AuthDatabase }): BetterAuthPlugin => ({
  id: 'malm-pending-invitations',
  hooks: {
    after: [
      {
        matcher: (ctx) => ctx.path === '/organization/get-invitation',
        // Better Auth returns only the inviter's email; the join page shows the name.
        handler: createAuthMiddleware(async (ctx) => {
          const returned = fetchedInvitationSchema.safeParse(ctx.context.returned);
          if (!returned.success) {
            return;
          }
          const [inviter] = await database
            .select({ name: user.name })
            .from(user)
            .where(eq(user.id, returned.data.inviterId))
            .limit(1);
          return ctx.json({ ...returned.data, inviterName: inviter?.name ?? null });
        }),
      },
    ],
  },
  endpoints: {
    listPendingInvitations: createAuthEndpoint(
      '/malm/organization/pending-invitations',
      {
        method: 'GET',
        query: pendingInvitationsQuerySchema,
        use: [sessionMiddleware],
      },
      async (ctx) => {
        const { organizationId } = ctx.query;
        const role = await membershipRole(database, ctx.context.session.user.id, organizationId);
        const roles = role?.split(',').map((part) => part.trim()) ?? [];
        if (roles.length === 0) {
          throw new APIError('FORBIDDEN', { message: 'Only members list invitations.' });
        }
        const rows = await database
          .select({
            id: invitation.id,
            email: invitation.email,
            role: invitation.role,
            expiresAt: invitation.expires_at,
            createdAt: invitation.created_at,
          })
          .from(invitation)
          .where(
            and(
              eq(invitation.organization_id, organizationId),
              eq(invitation.status, 'pending'),
              gt(invitation.expires_at, new Date()),
            ),
          )
          .orderBy(desc(invitation.id));
        // An invitation id is its link: only an owner may see one that makes an owner, as in Better Auth's own list.
        const isOwner = roles.includes('owner');
        const visible = isOwner
          ? rows
          : rows.filter(
              (row) => !(row.role ?? '').split(',').some((part) => part.trim() === 'owner'),
            );
        if (isOwner || roles.includes('admin')) {
          return ctx.json(visible);
        }
        // A member gets no id: with it they could open the link and join as the invited person.
        return ctx.json(
          visible.map(({ email, role: invited, createdAt }) => ({
            email,
            role: invited,
            createdAt,
          })),
        );
      },
    ),
  },
});
