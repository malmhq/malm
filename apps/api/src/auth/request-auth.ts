import type { IncomingHttpHeaders } from 'node:http';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ApiError, type ActorPrincipal } from '@malm/contracts';
import { orgParamsSchema, routeAccessSchema } from '../request-handling/request.schema.ts';
import type { RequestContext } from '../request-handling/request-context.ts';
import { CLI_ACCESS_TOKEN_PREFIX, isBuiltInCliCredential } from './built-in/cli-token-prefix.ts';
import { orgAuthRequired } from './auth-errors.ts';
import { requireTrustedOrigin, type WebApp } from './web-app.ts';

/** Public routes that carry no Malm credential; each sets its own caching below. */
const unauthenticatedAccess = new Set([
  'browser_session',
  'public',
  'oauth_callback',
  'built_in_auth',
  'html_page',
  'web_app',
]);

/** A public run read takes a bearer credential when one is sent and none otherwise; the route then sets its own caching. */
const needsNoCredential = (request: FastifyRequest) => {
  const { access } = routeAccessSchema.parse(request.routeOptions.config);
  return (
    unauthenticatedAccess.has(access) || (access === 'public_run' && !request.headers.authorization)
  );
};

/** Whether an accepted credential is a built-in CLI access token; refuse every other presentation. */
const isCliToken = (secret: string, oauth: boolean) => {
  // An access token with the OAuth header is the only built-in CLI credential a
  // request may carry. Refuse every other presentation here: a built-in
  // credential is never an organization API key.
  const builtInCredential = isBuiltInCliCredential(secret);
  const builtInCliToken = oauth && secret.startsWith(CLI_ACCESS_TOKEN_PREFIX);
  const builtInKey = secret.startsWith('malm_');
  // Every other presentation of a built-in credential is refused above or
  // below: the kind header and the token prefix must agree.
  if (builtInCredential && !builtInCliToken) {
    throw orgAuthRequired('This API does not accept built-in CLI login tokens.');
  }
  if (oauth && !builtInCliToken) {
    throw orgAuthRequired('OAuth login is unavailable for this API.');
  }
  if (!builtInCliToken && !builtInKey) {
    throw orgAuthRequired('This API accepts only malm_ organization API keys.');
  }
  return builtInCliToken;
};

/** The bearer secret a request presents and whether it is a built-in CLI access token. */
const presentedCredential = (headers: IncomingHttpHeaders) => {
  const bearer = headers.authorization;
  if (!bearer || !/^Bearer [^\s]+$/u.test(bearer)) {
    throw orgAuthRequired();
  }
  const kind = headers['malm-credential-type'];
  if (kind !== undefined && kind !== 'oauth') {
    throw orgAuthRequired('OAuth login is unavailable for this API.');
  }
  const secret = bearer.slice(7);
  return { secret, cliToken: isCliToken(secret, kind === 'oauth') };
};

/** The principal for a browser session cookie, after the Origin check for a request that changes data. */
const sessionPrincipal = async (
  request: FastifyRequest,
  session: NonNullable<Parameters<typeof authenticateRequests>[1]['session']>,
) => {
  const orgId = orgParamsSchema.safeParse(request.params).data?.orgId;
  // Only /v1/me has no organization in its path: it uses the session's active one.
  if (!orgId && routeAccessSchema.parse(request.routeOptions.config).access !== 'identity') {
    throw orgAuthRequired('Sign in with a bearer credential for this route.');
  }
  requireTrustedOrigin(request.method, request.headers.origin, session);
  return session.verify(new Headers({ cookie: request.headers.cookie ?? '' }), orgId);
};

/**
 * A public run read with a session cookie is the member's own read. A cookie that does not
 * verify for this organization (signed out, expired, not a member) leaves the read public.
 */
const publicExecutionPrincipal = async (
  request: FastifyRequest,
  session: Parameters<typeof authenticateRequests>[1]['session'],
  context: RequestContext,
) => {
  const { access } = routeAccessSchema.parse(request.routeOptions.config);
  if (
    !session ||
    access !== 'public_run' ||
    request.headers.authorization ||
    !request.headers.cookie
  ) {
    return;
  }
  await sessionPrincipal(request, session).then(
    (principal) => context.principals.set(request, principal),
    (error: unknown) => {
      if (!(error instanceof ApiError)) {
        throw error;
      }
    },
  );
};

/** Verify the credential on every public request whose route requires one. */
export const authenticateRequests = (
  publicApi: FastifyInstance,
  verifiers: {
    cli: (token: string) => Promise<ActorPrincipal & { oauth_role: string; member_role: string }>;
    key: (secret: string) => Promise<ActorPrincipal>;
    /** Set only when the browser session login is on: the session, checked against the organization in the URL. */
    session?: WebApp & {
      verify: (
        headers: Headers,
        orgId: string | undefined,
      ) => Promise<ActorPrincipal & { oauth_role: string; member_role: string }>;
    };
  },
  context: RequestContext,
) => {
  publicApi.addHook('onRequest', async (request, reply) => {
    if (!request.routeOptions.url) {
      throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Resource not found.' });
    }
    if (needsNoCredential(request)) {
      reply.header('Cache-Control', 'no-store');
      await publicExecutionPrincipal(request, verifiers.session, context);
      return;
    }
    // A request with an Authorization header keeps the bearer path; a cookie alone is the session login.
    if (verifiers.session && !request.headers.authorization && request.headers.cookie) {
      context.principals.set(request, await sessionPrincipal(request, verifiers.session));
      reply.header('Cache-Control', 'private, no-store');
      return;
    }
    const { secret, cliToken } = presentedCredential(request.headers);
    const verifier = cliToken ? verifiers.cli : verifiers.key;
    context.principals.set(request, await verifier(secret));
    reply.header('Cache-Control', 'private, no-store');
  });
};
