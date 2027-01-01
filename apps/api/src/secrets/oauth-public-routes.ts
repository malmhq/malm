import type { FastifyReply, FastifyRequest } from 'fastify';
import type { ZodApp } from '../openapi/openapi.ts';
import { ApiError } from '@malm/contracts';
import type { Database } from '../database/connection.ts';
import { inOrganization, inOrganizationWrite } from '../database/client.ts';
import type { BrowserReportAccess } from '../auth/built-in/browser-session.ts';
import { secretOAuth } from './oauth.ts';
import { secretChanged } from './oauth-errors.ts';
import { consentLink, secretOAuthConsentPath } from './oauth-consent.ts';
import { readSecret } from './service.ts';
import { oauthConsentParamsSchema } from './secrets.schema.ts';
import type { SecretCipher } from './encryption.ts';

/** What a browser sees when it has no Malm session of an admin of the organization. */
export const oauthRefusal =
  'This browser is not signed in to Malm as an admin of this organization. Sign in as an admin, then open the same link again. Nothing was saved.';

type Options = {
  pool: Database;
  secrets: SecretCipher | undefined;
  secretRedirectUri: string | undefined;
  /** The browser's Malm session; without it every browser is refused. */
  browserSession: BrowserReportAccess['authenticate'] | undefined;
  requireAdmin: (organizationId: string, userId: string) => Promise<void>;
};

const clientRoute = (publicApi: ZodApp, options: Options) => {
  publicApi.get(
    '/v1/public/oauth-client',
    {
      config: { access: 'public' },
      schema: { summary: 'Read the public OAuth client metadata document.' },
    },
    (_request, reply) => {
      if (!options.secretRedirectUri) {
        throw new ApiError({
          status: 503,
          code: 'SECRET_OAUTH_CALLBACK_UNAVAILABLE',
          message: 'The operator must configure the HTTPS OAuth callback.',
        });
      }
      return reply.header('Cache-Control', 'public, max-age=300').send({
        client_id: new URL('/v1/public/oauth-client', options.secretRedirectUri).href,
        client_name: 'Malm',
        redirect_uris: [options.secretRedirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      });
    },
  );
};

class BrowserRefusedError extends Error {}

const requireAdmin = async (options: Options, orgId: string, userId: string) => {
  try {
    await options.requireAdmin(orgId, userId);
  } catch (error) {
    throw error instanceof ApiError && error.code === 'ORG_ADMIN_REQUIRED'
      ? new BrowserRefusedError()
      : error;
  }
};

/** The Malm session of a browser whose person is an admin of the organization now. */
const adminSession = async (request: FastifyRequest, options: Options, orgId: string) => {
  // Only the cookie counts, and it is read on the API's own address.
  const browser = new Request(new URL('/', options.secretRedirectUri), {
    headers: { cookie: request.headers.cookie ?? '' },
  });
  const access = await options.browserSession?.(browser, orgId);
  if (!access) {
    throw new BrowserRefusedError();
  }
  const { session, state } = access;
  if (state.status === 'signed-out') {
    return { signInUrl: session.signInUrl };
  }
  await requireAdmin(options, orgId, state.user_id);
  return { user_id: state.user_id, session_id: state.session_id };
};

const configured = ({ secrets, secretRedirectUri }: Options) => {
  if (!secrets || !secretRedirectUri) {
    throw new ApiError({
      status: 503,
      code: 'SECRET_OAUTH_CALLBACK_UNAVAILABLE',
      message: 'OAuth callback unavailable',
    });
  }
  return { service: secretOAuth(secrets, secretRedirectUri), secretRedirectUri };
};

const userScope = (orgId: string, userId: string) => ({
  actor: { kind: 'user' as const, id: userId },
  org_id: orgId,
});

/** Runs one step of the browser sign-in; a failure is a plain page that names no cause. */
const browserStep = async (reply: FastifyReply, step: () => Promise<FastifyReply>) => {
  reply
    .header('Cache-Control', 'no-store')
    .header('Referrer-Policy', 'no-referrer')
    .header('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  try {
    return await step();
  } catch (error) {
    const isRefused = error instanceof BrowserRefusedError;
    return reply
      .code(isRefused ? 403 : 400)
      .type('text/plain')
      .send(
        isRefused
          ? oauthRefusal
          : 'Authorization was not completed. Return to Malm, check the secret and authorize again. No evaluation was started.',
      );
  }
};

/** Where the printed link leads: an admin goes on to the provider; opening it saves nothing. */
const consentRoute = (publicApi: ZodApp, options: Options) => {
  publicApi.get(
    secretOAuthConsentPath,
    {
      exposeHeadRoute: false,
      config: { access: 'browser_session' },
      schema: {
        summary: 'Send a signed-in admin to the provider to authorize a secret.',
        params: oauthConsentParamsSchema,
      },
    },
    (request, reply) =>
      browserStep(reply, async () => {
        const { service, secretRedirectUri } = configured(options);
        const { orgId, secretId } = request.params;
        const admin = await adminSession(request, options, orgId);
        if (admin.signInUrl) {
          return reply.redirect(admin.signInUrl(consentLink(secretRedirectUri, orgId, secretId)));
        }
        const row = await inOrganization(options.pool, userScope(orgId, admin.user_id), (db) =>
          readSecret(db, orgId, secretId),
        );
        return reply.redirect(await service.consentUrl(row, admin.session_id));
      }),
  );
};

const callbackRoute = (publicApi: ZodApp, options: Options) => {
  publicApi.get(
    '/v1/secrets/oauth/callback',
    {
      exposeHeadRoute: false,
      config: { access: 'oauth_callback' },
      schema: {
        summary: 'Receive the browser redirect that finishes a secret OAuth authorization.',
      },
    },
    (request, reply) =>
      browserStep(reply, async () => {
        const { service } = configured(options);
        if (request.url.length > 20000) {
          throw secretChanged('OAuth callback too long');
        }
        const query = new URL(request.url, 'https://callback.invalid').searchParams;
        const state = service.decodeState(query.get('state') ?? '');
        // The state is bound to the Malm session it was made for (RFC 9700 section 2.1). Every
        // check runs before the code is used, so a refused browser leaves the sign-in waiting.
        const admin = await adminSession(request, options, state.org_id);
        if (admin.signInUrl || admin.session_id !== state.session_id) {
          throw new BrowserRefusedError();
        }
        const scope = userScope(state.org_id, admin.user_id);
        // Read and bind the callback state in one short transaction, exchange
        // the code with no transaction open, then save in a second one. The
        // save is guarded by the row revision and credentials read here.
        const row = await inOrganization(options.pool, scope, async (db) => {
          const row = await readSecret(db, state.org_id, state.id);
          if (row.revision !== state.revision) {
            throw secretChanged('OAuth revision changed');
          }
          return row;
        });
        await service.complete(
          (work) => inOrganizationWrite(options.pool, scope, work),
          row,
          query,
        );
        return reply
          .type('text/plain')
          .send('Secret authorized. Return to the Malm CLI. No evaluation was started.');
      }),
  );
};

/** The public OAuth client document, and the two browser steps of an admin's sign-in. */
export const secretOAuthPublicRoutes = (publicApi: ZodApp, options: Options) => {
  clientRoute(publicApi, options);
  consentRoute(publicApi, options);
  callbackRoute(publicApi, options);
};
