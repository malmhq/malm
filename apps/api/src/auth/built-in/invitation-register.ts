import { and, count, eq } from 'drizzle-orm';
import { APIError, createAuthEndpoint, formCsrfMiddleware } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import type { BetterAuthPlugin } from 'better-auth';
import { newId } from '@malm/contracts';
import {
  account,
  type AuthDatabase,
  type AuthTransaction,
  invitation,
  member,
  organization,
  user,
} from './database/schema.ts';
import { normalizeAccountEmail } from './lockout.ts';
import { invitationRegisterBodySchema } from './invitation-register.schema.ts';

/**
 * The invite-only replacement for public email sign-up. A new account is created
 * only when a pending, unexpired invitation authorizes it, and the email is
 * always the invitation's — never a client-supplied value. Accepting the
 * invitation, creating the credential account, adding the membership and
 * starting the session happen in one transaction, with the conditional
 * invitation update as the single-use guard against double acceptance.
 */
type InvitationRegisterDependencies = { database: AuthDatabase };

const invitationNotFound = () =>
  new APIError('BAD_REQUEST', {
    message: 'Invitation not found',
    code: 'INVITATION_NOT_FOUND',
  });

const accountAlreadyExists = () =>
  new APIError('UNPROCESSABLE_ENTITY', {
    message: 'An account already exists for this email. Sign in and accept the invitation instead.',
    code: 'ACCOUNT_ALREADY_EXISTS',
  });

const assertPasswordLength = (
  limits: { minPasswordLength: number; maxPasswordLength: number },
  password: string,
) => {
  if (password.length < limits.minPasswordLength) {
    throw new APIError('BAD_REQUEST', {
      message: 'Password too short',
      code: 'PASSWORD_TOO_SHORT',
    });
  }
  if (password.length > limits.maxPasswordLength) {
    throw new APIError('BAD_REQUEST', {
      message: 'Password too long',
      code: 'PASSWORD_TOO_LONG',
    });
  }
};

/**
 * The invitation is the whole authority: unknown, expired, cancelled, accepted
 * and rejected ids are indistinguishable, exactly like the existing
 * accept-invitation path.
 */
const readPendingInvitation = async (tx: AuthTransaction, invitationId: string) => {
  const [record] = await tx
    .select({
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      organization_id: invitation.organization_id,
      status: invitation.status,
      expires_at: invitation.expires_at,
    })
    .from(invitation)
    .where(eq(invitation.id, invitationId))
    .limit(1);
  if (!record || record.status !== 'pending' || record.expires_at.getTime() <= Date.now()) {
    throw invitationNotFound();
  }
  return record;
};

const assertOrganizationExists = async (tx: AuthTransaction, organizationId: string) => {
  const [linkedOrganization] = await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .limit(1);
  if (!linkedOrganization) {
    throw new APIError('BAD_REQUEST', {
      message: 'Organization not found',
      code: 'ORGANIZATION_NOT_FOUND',
    });
  }
};

/**
 * The conditional update is the single-use guard: a concurrent accept that
 * already flipped the status wins zero rows and is refused, so exactly one
 * request proceeds to create the account.
 */
const claimInvitation = async (tx: AuthTransaction, invitationId: string) => {
  const claimed = await tx
    .update(invitation)
    .set({ status: 'accepted' })
    .where(and(eq(invitation.id, invitationId), eq(invitation.status, 'pending')))
    .returning({ id: invitation.id });
  if (claimed.length === 0) {
    throw invitationNotFound();
  }
};

/**
 * An account for the invited email already exists: sign in and accept instead.
 * This reveals nothing beyond what the invitation holder knows. The throw rolls
 * the claim back, so the invitation stays pending.
 */
const assertNoExistingUser = async (tx: AuthTransaction, email: string) => {
  const [existing] = await tx
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, email))
    .limit(1);
  if (existing) {
    throw accountAlreadyExists();
  }
};

/**
 * The organization plugin's accept path refuses a new member once the
 * organization is at its membership limit (default 100; this repo does not
 * configure `membershipLimit`). Mirror that check with the same error code so
 * registration cannot exceed what accept-invitation allows. The throw rolls the
 * transaction back, leaving the invitation pending.
 */
const assertMembershipRoom = async (tx: AuthTransaction, organizationId: string) => {
  const membershipLimit = 100;
  const [memberCount] = await tx
    .select({ count: count() })
    .from(member)
    .where(eq(member.organization_id, organizationId));
  if ((memberCount?.count ?? 0) >= membershipLimit) {
    throw new APIError('FORBIDDEN', {
      message: 'Organization membership limit reached',
      code: 'ORGANIZATION_MEMBERSHIP_LIMIT_REACHED',
    });
  }
};

type NewAccount = {
  userId: string;
  name: string;
  email: string;
  passwordHash: string;
  organizationId: string;
  role: string;
};

const insertAccount = async (tx: AuthTransaction, input: NewAccount) => {
  // The unique email is the second guard: two concurrent registrations for the
  // same email through different invitations both pass the existing-user read,
  // so one insert loses here on the unique email constraint. The same 422 as the
  // read, and the throw rolls the transaction back, leaving the losing
  // invitation pending.
  const [insertedUser] = await tx
    .insert(user)
    .values({
      id: input.userId,
      name: input.name,
      email: input.email,
      email_verified: false,
      created_at: new Date(),
      updated_at: new Date(),
    })
    .onConflictDoNothing({ target: user.email })
    .returning({ id: user.id });
  if (!insertedUser) {
    throw accountAlreadyExists();
  }
  await tx.insert(account).values({
    id: newId(),
    account_id: input.userId,
    provider_id: 'credential',
    user_id: input.userId,
    password: input.passwordHash,
    created_at: new Date(),
    updated_at: new Date(),
  });
  await tx.insert(member).values({
    id: newId(),
    organization_id: input.organizationId,
    user_id: input.userId,
    role: input.role,
    created_at: new Date(),
  });
};

const acceptInvitation = (
  database: AuthDatabase,
  input: { invitationId: string; userId: string; name: string; passwordHash: string },
) =>
  database.transaction(async (tx) => {
    const record = await readPendingInvitation(tx, input.invitationId);
    await assertOrganizationExists(tx, record.organization_id);
    const email = normalizeAccountEmail(record.email);
    await claimInvitation(tx, record.id);
    await assertNoExistingUser(tx, email);
    await assertMembershipRoom(tx, record.organization_id);
    await insertAccount(tx, {
      userId: input.userId,
      name: input.name,
      email,
      passwordHash: input.passwordHash,
      organizationId: record.organization_id,
      role: record.role?.trim() || 'member',
    });
    return { userId: input.userId, email, organizationId: record.organization_id };
  });

export const invitationRegisterPlugin = ({
  database,
}: InvitationRegisterDependencies): BetterAuthPlugin => ({
  id: 'malm-invitation-register',
  // The same 3 requests per 10 seconds budget as the email sign-up this replaces.
  rateLimit: [{ pathMatcher: (path) => path === '/invitation/register', window: 10, max: 3 }],
  endpoints: {
    registerFromInvitation: createAuthEndpoint(
      '/invitation/register',
      {
        method: 'POST',
        body: invitationRegisterBodySchema,
        // The same signed-out CSRF protection as `/sign-up/email`: a foreign
        // Origin (or cross-site form navigation) is refused before any work.
        use: [formCsrfMiddleware],
      },
      async (ctx) => {
        const { invitationId, name, password } = ctx.body;
        assertPasswordLength(ctx.context.password.config, password);

        // Hashed the same way email sign-up hashes it, before any row is written.
        const passwordHash = await ctx.context.password.hash(password);
        const userId = ctx.context.generateId({ model: 'user' }) || newId();
        const created = await acceptInvitation(database, {
          invitationId,
          userId,
          name,
          passwordHash,
        });

        // Start the session like a normal sign-in so the page can continue to
        // /members; the active organization is the one the invitation names,
        // written in the same create call.
        const createdSession = await ctx.context.internalAdapter.createSession(
          created.userId,
          undefined,
          {
            activeOrganizationId: created.organizationId,
          },
        );
        await setSessionCookie(
          ctx,
          {
            session: createdSession,
            user: {
              id: created.userId,
              email: created.email,
              name,
              emailVerified: false,
              image: null,
              createdAt: new Date(),
              updatedAt: new Date(),
            },
          },
          false,
        );
        return ctx.json({
          token: createdSession.token,
          user: { id: created.userId, email: created.email },
        });
      },
    ),
  },
});
