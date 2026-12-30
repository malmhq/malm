import type { BetterAuthOptions } from 'better-auth';
import { bearer, emailOTP, organization } from 'better-auth/plugins';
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
  organizationAdditionalFields,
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
import {
  isLocalServer,
  localSignIn,
  localSignInPrefix,
  localSignInRateLimit,
} from './local-sign-in.ts';
import type { Mailer } from './mail.ts';
import { invitationRegisterPlugin } from './invitation-register.ts';
import { organizationAccess, organizationRoles } from './access.ts';
import { organizationApiKeys } from './api-key.ts';
import { authHooks } from './auth-hooks.ts';
import { errorHandling } from './last-owner.ts';
import { selfServeOrganization } from './self-serve-organization.ts';
import { joinDomainOrganization } from './domain-organization.ts';
import { domainChoice } from './domain-choice.ts';
import {
  isProviderRequest,
  type SocialOptions,
  socialAuthOptions,
  socialProviderNames,
} from './social.ts';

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
  webAppPreviewDomain?: string | undefined;
  /** Set only for a server no other machine can reach; see `local-sign-in.ts`. */
  localSignIn?: boolean;
  /**
   * Receives password-reset tokens. Only the operator CLI sets it; without it the
   * browser reset endpoint is disabled, because it would let anyone trigger mail.
   */
  resetPassword?: ResetPasswordDelivery;
  /** Optional Google and GitHub sign-in. */
  social?: SocialOptions;
  /** Optional outgoing mail for invitations. The operator commands mail their own links. */
  mail?: Mailer;
};

/**
 * Better Auth ids are UUID v7 like every other server-made id. The library's
 * `uuid` setting is v4, so the generator is a function. Better Auth skips
 * origin checks when NODE_ENV=test; keep them on, because the production
 * default is enabled and a test process must not disable CSRF.
 */
export const authAdvanced = {
  disableOriginCheck: false,
  database: { generateId: () => newId() },
};

const assertOrganizationName = (name: string) => {
  if (name.trim() === '' || name.length > 120) {
    throw new APIError('BAD_REQUEST', {
      message: 'Organization names must be 1 to 120 characters.',
    });
  }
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
    // Better Auth gates by-ID invitation actions on a verified email for
    // serial, predictable or custom ids. Our custom generator mints UUID v7
    // invitation ids, which are opaque, so the gate is off as it was with the
    // library's default generator.
    requireEmailVerificationOnInvitation: false,
    // The defaults plus `apiKey`: owners and admins manage organization keys.
    ac: organizationAccess,
    roles: organizationRoles,
    // With mail configured the hook emails the invitation; without it the hook does nothing.
    // It must never log the invitation or its link.
    // The members page invites through Better Auth; the operator command applies
    // the same two rules: 48 hours, and a re-invite cancels the old link.
    invitationExpiresIn: invitationLifetimeSeconds,
    cancelPendingInvitationsOnReInvite: true,
    sendInvitationEmail,
    schema: {
      organization: {
        fields: organizationFields,
        additionalFields: organizationAdditionalFields,
      },
      member: { fields: memberFields },
      invitation: { fields: invitationFields },
      session: { fields: { activeOrganizationId: 'active_organization_id' } },
    },
    organizationHooks: {
      beforeCreateOrganization: ({
        organization: draft,
      }: {
        organization: { name?: string; logo?: unknown; metadata?: unknown };
      }) => {
        // Only the server writes the logo, and nothing here uses metadata.
        if (draft.logo !== undefined || draft.metadata !== undefined) {
          throw new APIError('BAD_REQUEST', {
            message: 'An organization is created without a logo or metadata.',
          });
        }
        assertOrganizationName(draft.name ?? '');
        return Promise.resolve();
      },
      // Better Auth 1.7.29 takes any string for slug, logo and metadata here, so only these may change.
      beforeUpdateOrganization: ({
        organization: changes,
      }: {
        organization: Record<string, unknown>;
      }) => {
        // A field the plugin does not take arrives as no change at all.
        const fields = Object.keys(changes);
        if (
          fields.length === 0 ||
          fields.some((field) => field !== 'name' && field !== 'domainJoin')
        ) {
          throw new APIError('BAD_REQUEST', {
            message: 'Only the organization name and company email joining can be changed.',
          });
        }
        if (typeof changes['name'] === 'string') {
          assertOrganizationName(changes['name']);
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
const webAppAuthOptions = ({ baseUrl, webAppOrigin, webAppPreviewDomain }: BuiltInAuthOptions) => ({
  advanced: authAdvanced,
  trustedOrigins: [new URL(baseUrl).origin]
    .concat(webAppOrigin ?? [])
    .concat(webAppPreviewDomain ? `https://*.${webAppPreviewDomain}` : []),
});

/**
 * Email one-time-code sign-in, only with a mail server. The plugin's other routes (verify email,
 * reset password, change email) stay off. Defaults relied on, from the Better Auth email-otp docs
 * and 1.7.29 types: `expiresIn` "Expiry time of the OTP in seconds, @default 300 (5 minutes)";
 * `allowedAttempts` "Allowed attempts for the OTP code, @default 3"; `otpLength` 6; rate limit
 * "window: 60, max: 3" on `/sign-in/email-otp` and `/email-otp/send-verification-otp`. The code is
 * stored per email, so a code for one email cannot sign in another.
 */
const signInCodeLifetimeSeconds = 300;
const signInCodePlugin = (mail: Mailer) =>
  emailOTP({
    expiresIn: signInCodeLifetimeSeconds,
    sendVerificationOTP: async ({ email, otp, type }) => {
      if (type === 'sign-in') {
        await mail.signInCode({ to: email, code: otp, lifetimeSeconds: signInCodeLifetimeSeconds });
      }
    },
  });

const signInCodeDisabledPaths = [
  '/email-otp/check-verification-otp',
  '/email-otp/verify-email',
  '/email-otp/request-password-reset',
  '/email-otp/reset-password',
  '/forget-password/email-otp',
  '/email-otp/request-email-change',
  '/email-otp/change-email',
];

// The plugin's own exchange and approval endpoints mint a session token and
// take no organization; `cli.ts` replaces them with org-bound CLI tokens.
// The api-key plugin's HTTP routes are off too: key management is CLI-only,
// through `/v1/orgs/:org/api-keys`, so no Better Auth session may create,
// list, get, delete or update a key over HTTP. The server-side
// `auth.api.createApiKey` still runs for the product API.
// Organization deletion is off too: every tenant row cascades from the
// organization, so no session may delete one over HTTP.
const authDisabledPaths = (mail: Mailer | undefined) => [
  '/device/token',
  '/device/approve',
  '/device/deny',
  '/organization/delete',
  '/api-key/create',
  '/api-key/list',
  '/api-key/get',
  '/api-key/delete',
  '/api-key/update',
  ...(mail ? signInCodeDisabledPaths : []),
];

const rateLimitRules = (baseUrl: string) => ({
  '/local-sign-in': localSignInRateLimit(baseUrl),
  '/sign-in/email': { window: 60, max: 30 },
  // Open sign-up lets any new user send mail from the server's address.
  '/organization/invite-member': { window: 86400, max: 50 },
});

/**
 * Adds the domain rule to the user-create hooks. Only a code or a provider proves the email;
 * password and operator-made users stay as made.
 */
const withDomainRule = (
  hooks: BetterAuthOptions['databaseHooks'],
  rules: {
    joinOrganization: ReturnType<typeof joinDomainOrganization>;
    cliTokens: ReturnType<typeof createCliTokens>;
  },
): BetterAuthOptions['databaseHooks'] => ({
  ...hooks,
  user: {
    update: {
      ...hooks?.user?.update,
      // Better Auth 1.7.29 revokeUnprovenAccountAccess (db/revoke-unproven-account-access.mjs) calls
      // updateUser(id, { emailVerified: true }) only after atomicVerifyOTP accepted the code and only
      // for a user whose emailVerified was false. It deletes accounts and sessions but not CLI logins.
      after: async (updated, context) => {
        if (context?.path === '/sign-in/email-otp' && updated.emailVerified) {
          await rules.cliTokens.revokeUser(updated.id);
        }
      },
    },
    create: {
      ...hooks?.user?.create,
      after: async (created, context) => {
        if (
          created.emailVerified &&
          (context?.path === '/sign-in/email-otp' || isProviderRequest(context?.path))
        ) {
          await rules.joinOrganization(created);
        }
      },
    },
  },
});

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
  const joinOrganization = joinDomainOrganization({ database, linkOrganization });
  const hasProviders = socialProviderNames(options.social).length > 0;
  const invitations = invitationMail(options.mail, options.webAppOrigin ?? options.baseUrl);
  return {
    appName: 'Malm',
    baseURL: options.baseUrl,
    secret: options.secret,
    telemetry: { enabled: false },
    ...errorHandling,
    ...webAppAuthOptions(options),
    disabledPaths: authDisabledPaths(options.mail),
    database: drizzleAdapter(database, { provider: 'pg', schema: authTables }),
    emailAndPassword: {
      enabled: true,
      // Built-in identity is invite-only: no public sign-up and no setting to
      // turn it on. Better Auth refuses `/sign-up/email` before any user lookup,
      // so the refusal is identical whether or not the email has an account.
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
      // A provider sign-in with a provider-verified email opens the account that has that
      // email. A local account may still be unverified (invitations create them so), so the
      // link hook below strips its password first. Without a provider nothing links.
      accountLinking: {
        enabled: hasProviders,
        // The default refuses to link an unverified local account, which is the safe answer for
        // password-only servers. Here the link hook empties such an account first, so the gate
        // would only make a verified provider email useless. Revisit when Better Auth removes it.
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- the link hook below makes the gate redundant here
        requireLocalEmailVerified: false,
      },
    },
    verification: {
      fields: verificationFields,
      // Reset and local sign-in tokens are stored as SHA-256 hashes, so a database read cannot
      // replay one.
      storeIdentifier: {
        default: 'plain',
        overrides: { 'reset-password:': 'hashed', [localSignInPrefix]: 'hashed' },
      },
    },
    // One database counter across API instances. Users behind one address share the
    // sign-in budget, so allow 30 per minute; the per-email lockout stops guessing.
    rateLimit: {
      enabled: true,
      storage: 'database',
      fields: { lastRequest: 'last_request' },
      customRules: rateLimitRules(options.baseUrl),
    },
    databaseHooks: withDomainRule(social.databaseHooks, {
      joinOrganization,
      cliTokens,
    }),
    hooks: authHooks(database),
    plugins: [
      organizationPlugin(database, linkOrganization, invitations.send),
      invitations.plugin,
      pendingInvitations({ database }),
      bearer(),
      deviceFlow(options.webAppOrigin),
      cliPlugin({ database, tokens: cliTokens }),
      domainChoice({ database, linkOrganization }),
      organizationApiKeys(),
      invitationRegisterPlugin({ database }),
      ...(options.localSignIn && isLocalServer(options.baseUrl, options.webAppOrigin)
        ? [localSignIn(database)]
        : []),
      ...(options.mail ? [signInCodePlugin(options.mail)] : []),
      ...(hasProviders ? [selfServeOrganization({ database, linkOrganization })] : []),
    ],
  } satisfies BetterAuthOptions;
};
