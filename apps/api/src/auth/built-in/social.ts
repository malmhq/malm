import { and, eq, gt, sql } from 'drizzle-orm';
import type { BetterAuthOptions } from 'better-auth';
import { APIError } from 'better-auth/api';
import { revokeUser } from './cli-token.ts';
import {
  account,
  type AuthDatabase,
  invitation,
  session,
  user,
  verification,
} from './database/schema.ts';
import { credentialExists, stillAuthorized } from './access-recheck.ts';
import { normalizeAccountEmail } from './lockout.ts';

type OAuthApp = { clientId: string; clientSecret: string };

/** Optional Google and GitHub sign-in. Without a provider the server stays invite-only. */
export type SocialOptions = { google?: OAuthApp; github?: OAuthApp; signUpOpen?: boolean };

export const socialProviderNames = (social: SocialOptions | undefined) =>
  (['google', 'github'] as const).filter((name) => social?.[name] !== undefined);

const hasPendingInvitation = async (database: AuthDatabase, email: string) => {
  const [pending] = await database
    .select({ id: invitation.id })
    .from(invitation)
    .where(
      and(
        sql`lower(${invitation.email}) = ${normalizeAccountEmail(email)}`,
        eq(invitation.status, 'pending'),
        gt(invitation.expires_at, new Date()),
      ),
    )
    .limit(1);
  return pending !== undefined;
};

/** Browser sign-in and token sign-in through a provider; operator-made users are not checked. */
const isProviderRequest = (path: string | undefined) =>
  path === '/sign-in/social' || path?.startsWith('/callback/') === true;

/**
 * Only an email the provider marks verified creates an account, and a new person
 * with no account needs an open sign-up or an invitation for that email.
 */
const refuseUnwelcomeProviderUser =
  (database: AuthDatabase, signUpOpen: boolean) =>
  async (
    incoming: { email?: string | null; emailVerified?: boolean | null },
    context: { path?: string } | null,
  ) => {
    if (!isProviderRequest(context?.path)) {
      return;
    }
    if (incoming.emailVerified !== true) {
      throw new APIError('FORBIDDEN', {
        message: 'Your provider has not verified this email address.',
        code: 'PROVIDER_EMAIL_NOT_VERIFIED',
      });
    }
    if (!signUpOpen && !(await hasPendingInvitation(database, incoming.email ?? ''))) {
      throw new APIError('FORBIDDEN', {
        message: 'Sign-up is closed on this server. Ask an organization admin for an invitation.',
        code: 'SIGN_UP_CLOSED',
      });
    }
  };

/**
 * An invitation creates its account with an unverified email and a password the
 * inviter may know. The first provider sign-in that links such an account must
 * therefore take the password away: one transaction removes the credential and
 * any pending reset link, ends every session and CLI login, and marks the email
 * verified. A new provider user is not visible yet and is already verified.
 */
const neutralizeUnverifiedAccount = async (database: AuthDatabase, userId: string) => {
  await database.transaction(async (tx) => {
    const [existing] = await tx
      .select({ verified: user.email_verified })
      .from(user)
      .where(eq(user.id, userId))
      .for('update');
    if (!existing || existing.verified) {
      return;
    }
    await tx
      .delete(account)
      .where(and(eq(account.user_id, userId), eq(account.provider_id, 'credential')));
    await tx.delete(verification).where(eq(verification.value, userId));
    await tx.delete(session).where(eq(session.user_id, userId));
    await revokeUser(tx, userId);
    await tx.update(user).set({ email_verified: true }).where(eq(user.id, userId));
  });
};

/**
 * Nothing in Malm reads the tokens a provider hands over, and a failed insert
 * would put them in front of the log, so no provider token is stored.
 */
const noProviderTokens = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
};

/** The requests that verify or set a password and then create a session. */
const isPasswordRequest = (path: string | undefined) =>
  path === '/sign-in/email' || path === '/change-password' || path === '/invitation/register';

/**
 * A password request that passed its check before the link above committed would
 * otherwise create a session afterwards. The session is removed, and the request
 * fails, when the password it verified is gone.
 */
const refuseSessionWithoutPassword =
  (database: AuthDatabase) =>
  async (created: { id: string; userId: string }, context: { path?: string } | null) => {
    if (
      !isPasswordRequest(context?.path) ||
      (await stillAuthorized(database, created.userId, (tx) =>
        credentialExists(tx, created.userId),
      ))
    ) {
      return;
    }
    // A session made inside the request's own transaction is not visible here; the throw rolls it back.
    await database.delete(session).where(eq(session.id, created.id));
    throw new APIError('UNAUTHORIZED', {
      message: 'Sign in again.',
      code: 'SESSION_NOT_AUTHORIZED',
    });
  };

/** The Better Auth options for the configured providers; empty when none is set. */
export const socialAuthOptions = (
  database: AuthDatabase,
  social: SocialOptions | undefined,
): Pick<BetterAuthOptions, 'socialProviders' | 'databaseHooks'> => {
  const providers = socialProviderNames(social);
  if (!social || providers.length === 0) {
    return {};
  }
  const refuseUnwelcome = refuseUnwelcomeProviderUser(database, social.signUpOpen === true);
  return {
    socialProviders: Object.fromEntries(providers.map((name) => [name, { ...social[name] }])),
    databaseHooks: {
      user: {
        create: {
          before: async (incoming, context) => {
            await refuseUnwelcome(incoming, context);
          },
        },
      },
      session: { create: { after: refuseSessionWithoutPassword(database) } },
      account: {
        create: {
          before: async (created) => {
            // A password account made by an operator or a reset must not trigger this.
            if (providers.some((name) => name === created.providerId)) {
              await neutralizeUnverifiedAccount(database, created.userId);
              return { data: noProviderTokens };
            }
            return undefined;
          },
        },
        update: {
          before: (changes) =>
            Promise.resolve(
              Object.keys(noProviderTokens).some((field) => field in changes)
                ? { data: noProviderTokens }
                : undefined,
            ),
        },
      },
    },
  };
};
