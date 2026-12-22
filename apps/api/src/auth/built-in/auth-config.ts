import type { BetterAuthOptions } from 'better-auth';
import { bearer, organization } from 'better-auth/plugins';
import { APIError } from 'better-auth/api';
import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import { newId } from '@malm/contracts';
import {
  assertCancelable,
  cancelSupersededInvitations,
  pendingInvitations,
} from './invitations.ts';
import { type AuthDatabase, authTables } from './database/schema.ts';
import {
  accountFields,
  invitationFields,
  memberFields,
  organizationFields,
  sessionFields,
  userFields,
  verificationFields,
} from './auth-fields.ts';
import type { createCliTokens } from './cli-token.ts';
import { cliPlugin } from './cli.ts';
import { deviceFlow } from './device-flow.ts';
import { invitationLifetimeSeconds } from './admin-shared.ts';
import { invitationMail } from './invitation-mail.ts';
import type { Mailer } from './mail.ts';
import { invitationRegisterPlugin } from './invitation-register.ts';
import { organizationAccess, organizationRoles } from './access.ts';
import { organizationApiKeys } from './api-key.ts';
import { authHooks } from './auth-hooks.ts';
import { errorHandling } from './last-owner.ts';
import { selfServeOrganization } from './self-serve-organization.ts';
import { type SocialOptions, socialAuthOptions, socialProviderNames } from './social.ts';

/** One reset token, as the operator CLI captures it instead of sending mail. */
export type ResetPasswordDelivery = (data: {
  user: { id: string; email: string };
  token: string;
  url: string;
}) => Promise<void>;

export type BuiltInAuthOptions = {
  databaseUrl: string;
  databasePoolSize?: number;
  secret: string;
  baseUrl: string;
  /** Optional web app origin: trusted by Better Auth, and the session cookie is shared with its parent domain. */
  webAppOrigin?: string;
  /**
   * Receives password-reset tokens. Only the operator CLI sets it; without it the
   * browser reset endpoint is disabled, because it would let anyone trigger mail.
   */
  resetPassword?: ResetPasswordDelivery;
  /** Optional Google and GitHub sign-in; unset keeps the server invite-only. */
  social?: SocialOptions;
  /** Optional outgoing mail for invitations. The operator commands mail their own links. */
  mail?: Mailer;
};

/**
 * Better Auth ids are UUID v7 via a generator function (the library's `uuid` is v4).
 * Origin checks stay on under NODE_ENV=test so tests never disable CSRF.
 */
export const authAdvanced = {
  disableOriginCheck: false,
  database: { generateId: () => newId() },
};

const organizationPlugin = (
  database: AuthDatabase,
  linkOrganization: (organization: { id: string }) => Promise<void>,
  sendInvitationEmail: (data: unknown) => Promise<void>,
) =>
  organization({
    // Only the operator CLI creates organizations. A public caller gets 403;
    // the server-side create path with `userId` still works for the operator.
    allowUserToCreateOrganization: false,
    // Our UUID v7 invitation ids are opaque, so the gate Better Auth applies to serial or
    // predictable ids is off, as with its default generator.
    requireEmailVerificationOnInvitation: false,
    // The defaults plus `apiKey`: owners and admins manage organization keys.
    ac: organizationAccess,
    roles: organizationRoles,
    // The hook emails invitations only when mail is configured and must never log them. The
    // operator command shares the 48-hour and re-invite rules.
    invitationExpiresIn: invitationLifetimeSeconds,
    cancelPendingInvitationsOnReInvite: true,
    sendInvitationEmail,
    schema: {
      organization: { fields: organizationFields },
      member: { fields: memberFields },
      invitation: { fields: invitationFields },
      session: { fields: { activeOrganizationId: 'active_organization_id' } },
    },
    organizationHooks: {
      beforeCreateOrganization: ({ organization: draft }: { organization: { name?: string } }) => {
        const name = draft.name ?? '';
        if (name.length < 1 || name.length > 120) {
          throw new APIError('BAD_REQUEST', {
            message: 'Organization names must be 1 to 120 characters.',
          });
        }
        return Promise.resolve();
      },
      afterCreateOrganization: async ({
        organization: created,
      }: {
        organization: { id: string; name: string };
      }) => {
        await linkOrganization({ id: created.id });
      },
      afterCreateInvitation: ({
        invitation: created,
      }: {
        invitation: { organizationId: string; email: string };
      }) => cancelSupersededInvitations(database, created.organizationId, created.email),
      beforeCancelInvitation: ({ invitation: current }: { invitation: { status: string } }) => {
        assertCancelable(current);
        return Promise.resolve();
      },
    },
  });

/** Trusted origins: the web app origin, when set, may sign in. The session cookie stays on the API host. */
const webAppAuthOptions = ({ baseUrl, webAppOrigin }: BuiltInAuthOptions) => ({
  advanced: authAdvanced,
  trustedOrigins: [new URL(baseUrl).origin, ...(webAppOrigin ? [webAppOrigin] : [])],
});

const rateLimitRules = {
  '/sign-in/email': { window: 60, max: 30 },
  // Open sign-up lets any new user send mail from the server's address.
  '/organization/invite-member': { window: 86400, max: 50 },
};

/** The Better Auth options for the built-in identity instance. */
export const builtInAuthConfig = ({
  options,
  database,
  cliTokens,
  linkOrganization,
}: {
  options: BuiltInAuthOptions;
  database: AuthDatabase;
  cliTokens: ReturnType<typeof createCliTokens>;
  linkOrganization: (organization: { id: string }) => Promise<void>;
}) => {
  const social = socialAuthOptions(database, options.social);
  const hasProviders = socialProviderNames(options.social).length > 0;
  const invitations = invitationMail(options.mail, options.baseUrl);
  return {
    appName: 'Malm',
    baseURL: options.baseUrl,
    secret: options.secret,
    telemetry: { enabled: false },
    ...errorHandling,
    ...webAppAuthOptions(options),
    // Plugin exchange and approval endpoints are replaced by `cli.ts`; api-key HTTP routes and
    // organization deletion are off (CLI-only keys, tenant rows cascade).
    disabledPaths: [
      '/device/token',
      '/device/approve',
      '/device/deny',
      '/organization/delete',
      '/api-key/create',
      '/api-key/list',
      '/api-key/get',
      '/api-key/delete',
      '/api-key/update',
    ],
    database: drizzleAdapter(database, { provider: 'pg', schema: authTables }),
    emailAndPassword: {
      enabled: true,
      // Invite-only: Better Auth refuses `/sign-up/email` before any user lookup, so the refusal
      // is identical whether or not the email has an account.
      disableSignUp: true,
      // A set-password or reset link ends every older session.
      revokeSessionsOnPasswordReset: true,
      // The same reset also ends CLI logins, which are not Better Auth sessions.
      onPasswordReset: async ({ user }) => {
        await cliTokens.revokeUser(user.id);
      },
      ...(options.resetPassword ? { sendResetPassword: options.resetPassword } : {}),
    },
    user: { fields: userFields },
    ...(social.socialProviders ? { socialProviders: social.socialProviders } : {}),
    session: { fields: sessionFields },
    account: {
      fields: accountFields,
      // A verified provider email opens the account with that email, which may be unverified
      // (invitations); the link hook strips its password first.
      accountLinking: {
        enabled: hasProviders,
        // The default gate would reject verified provider emails, but the link hook empties
        // unverified accounts first. Revisit when Better Auth removes it.
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- the link hook below makes the gate redundant here
        requireLocalEmailVerified: false,
      },
    },
    verification: {
      fields: verificationFields,
      // Reset tokens are stored as SHA-256 hashes, so a database read cannot replay one.
      storeIdentifier: { default: 'plain', overrides: { 'reset-password:': 'hashed' } },
    },
    // One database counter across API instances. Users behind one address share the
    // sign-in budget, so allow 30 per minute; the per-email lockout stops guessing.
    rateLimit: {
      enabled: true,
      storage: 'database',
      fields: { lastRequest: 'last_request' },
      customRules: rateLimitRules,
    },
    ...(social.databaseHooks ? { databaseHooks: social.databaseHooks } : {}),
    hooks: authHooks(database),
    plugins: [
      organizationPlugin(database, linkOrganization, invitations.send),
      invitations.plugin,
      pendingInvitations({ database }),
      bearer(),
      deviceFlow(),
      cliPlugin({ database, tokens: cliTokens }),
      organizationApiKeys(),
      invitationRegisterPlugin({ database }),
      ...(options.social?.signUpOpen && hasProviders
        ? [selfServeOrganization({ database, linkOrganization })]
        : []),
    ],
  } satisfies BetterAuthOptions;
};
