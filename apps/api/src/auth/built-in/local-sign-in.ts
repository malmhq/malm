/**
 * The local server's one-time sign-in. The operator command inside the API container mints a
 * token; the person's browser trades it, once, for the same session a password gives. It exists
 * only where the server has no address but plain http on this machine.
 */
import { randomBytes } from 'node:crypto';
import { APIError, createAuthEndpoint, getIP } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import type { BetterAuthPlugin } from 'better-auth';
import { claimSignInAttempt, releaseSignInAttempt } from './lockout.ts';
import { localSignInBodySchema } from './local-sign-in.schema.ts';
import type { AuthDatabase } from './database/schema.ts';

export const localSignInLifetimeSeconds = 120;

/** Verification rows under this prefix are stored hashed; see `auth-config.ts`. */
export const localSignInPrefix = 'local-sign-in:';

const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);

export const isLocalServer = (baseUrl: string, webAppOrigin?: string) => {
  const url = new URL(baseUrl);
  return url.protocol === 'http:' && loopbackHosts.has(url.hostname) && !webAppOrigin;
};

/**
 * A try from another web page is refused anyway, so it does not count: otherwise any page could
 * use up the person's sign-ins.
 */
export const localSignInRateLimit = (baseUrl: string) => (request: Request) =>
  request.headers.get('origin') === new URL(baseUrl).origin ? { window: 60, max: 30 } : false;

export const newLocalSignInToken = () => randomBytes(32).toString('base64url');

const refused = () =>
  new APIError('FORBIDDEN', {
    code: 'LOCAL_SIGN_IN_REFUSED',
    message: 'This sign-in only works from this server’s own page.',
  });

export const localSignIn = (database: AuthDatabase): BetterAuthPlugin => ({
  id: 'malm-local-sign-in',
  endpoints: {
    localSignIn: createAuthEndpoint(
      '/local-sign-in',
      { method: 'POST', body: localSignInBodySchema, requireHeaders: true },
      async (ctx) => {
        // Checked before the token is spent, so another page cannot use it up.
        const own = new URL(ctx.context.baseURL);
        if (ctx.headers.get('origin') !== own.origin) {
          throw refused();
        }
        const found = await ctx.context.internalAdapter.consumeVerificationValue(
          `${localSignInPrefix}${ctx.body.token}`,
        );
        const user = found && (await ctx.context.internalAdapter.findUserById(found.value));
        if (!user) {
          throw new APIError('UNAUTHORIZED', {
            code: 'INVALID_TOKEN',
            message: 'This sign-in link was used or has expired.',
          });
        }
        // A locked account stays locked, and a sign-in that works does not count against it.
        const clientIp = getIP(ctx.headers, ctx.context.options) ?? 'unknown';
        await claimSignInAttempt(database, user.email, clientIp);
        await releaseSignInAttempt(database, user.email, clientIp);
        const session = await ctx.context.internalAdapter.createSession(user.id);
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ success: true });
      },
    ),
  },
});
