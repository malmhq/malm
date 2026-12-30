import type { FastifyInstance } from 'fastify';
import { ApiError } from '@malm/contracts';

/** `origin` is where the web app runs: the API's own origin when the API serves it. */
export type WebApp = { origin: string; apiOrigin: string; previewDomain?: string | undefined };

/** The web app itself, or one of its previews: `https://<name>.<previewDomain>`. */
const isWebAppOrigin = (origin: string | undefined, webApp: WebApp): origin is string => {
  if (origin === webApp.origin) {
    return true;
  }
  const url = URL.parse(origin ?? '');
  return (
    webApp.previewDomain !== undefined &&
    url?.protocol === 'https:' &&
    url.origin === origin &&
    url.host.slice(url.host.indexOf('.') + 1) === webApp.previewDomain
  );
};

const corsPath = /^\/(?:v1|api\/auth)\//u;
const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CORS for the configured web app and its previews only, with credentials, on `/v1` and the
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
    const { origin } = request.headers;
    if (!isWebAppOrigin(origin, webApp)) {
      return;
    }
    reply.header('Access-Control-Allow-Origin', origin);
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

/**
 * A session request that changes data must come from the web app. When the app has its own
 * origin every session request must, reads too: the API's origin no longer uses the cookie here.
 * A same-origin read carries no Origin header, so a missing one is refused there as well.
 */
export const requireTrustedOrigin = (
  method: string,
  origin: string | undefined,
  webApp: WebApp,
) => {
  const checked = webApp.origin !== webApp.apiOrigin || !safeMethods.has(method);
  if (checked && !isWebAppOrigin(origin, webApp)) {
    throw new ApiError({
      status: 403,
      code: 'ORIGIN_NOT_ALLOWED',
      message: 'This request must come from the Malm web app.',
    });
  }
};
