import type { FastifyInstance } from 'fastify';
import { ApiError } from '@malm/contracts';

/** The only origin besides the API's own that may use the browser session on `/v1`. */
export type WebApp = { origin: string; apiOrigin: string };

const corsPath = /^\/(?:v1|api\/auth)\//u;
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CORS for the configured web app origin only, with credentials, on `/v1` and the
 * Better Auth routes. Any other origin gets no CORS header, so a browser keeps
 * the response from its page. Runs before every other hook so a preflight, which
 * carries no credential, is answered before authentication.
 */
export const webAppCors = (publicApi: FastifyInstance, webApp: WebApp) => {
  publicApi.addHook('onRequest', async (request, reply) => {
    if (!corsPath.test(request.url)) {
      return;
    }
    reply.header('Vary', 'Origin');
    if (request.headers.origin !== webApp.origin) {
      return;
    }
    reply.header('Access-Control-Allow-Origin', webApp.origin);
    reply.header('Access-Control-Allow-Credentials', 'true');
    if (request.method === 'OPTIONS' && request.headers['access-control-request-method']) {
      reply
        .header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE')
        .header('Access-Control-Allow-Headers', 'content-type, malm-analysis-view')
        .header('Access-Control-Max-Age', '600');
      await reply.code(204).send();
      return reply;
    }
  });
};

/** A session request that changes data must come from the web app or the API's own pages. */
export const requireTrustedOrigin = (
  method: string,
  origin: string | undefined,
  webApp: WebApp,
) => {
  if (!safeMethods.has(method) && origin !== webApp.origin && origin !== webApp.apiOrigin) {
    throw new ApiError({
      status: 403,
      code: 'ORIGIN_NOT_ALLOWED',
      message: 'This request must come from the Malm web app.',
    });
  }
};
