import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sendMembersPage } from './members-page.ts';
import type { PageSocial } from './social-page.ts';

/** The built-in HTML page, and the old reset page's redirect, are GET-only and pinned below. */
export const htmlPagePaths = new Set(['/reset-password', '/members', '/settings/:tab']);

/** Copy the client headers, replacing any forwarded address with the peer's own. */
const forwardedHeaders = (request: FastifyRequest) => {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (name === 'x-forwarded-for' || name === 'x-real-ip') {
      continue;
    }
    for (const item of value === undefined ? [] : [value].flat()) {
      headers.append(name, item);
    }
  }
  headers.set('x-forwarded-for', request.ip);
  return headers;
};

const sendAuthResponse = async (reply: FastifyReply, response: Response) => {
  reply.status(response.status);
  response.headers.forEach((value, key) => {
    if (key !== 'set-cookie' && key !== 'content-length') {
      reply.header(key, value);
    }
  });
  const setCookies = response.headers.getSetCookie();
  if (setCookies.length) {
    reply.header('set-cookie', setCookies);
  }
  return reply.send(response.body ? await response.text() : null);
};

export const builtInAuthRoutes = (
  publicApi: FastifyInstance,
  builtInAuth: {
    handler: (request: Request) => Promise<Response>;
    /** Set only when Google or GitHub sign-in is configured. */
    social?: PageSocial;
  },
  /** Set when the web app has its own origin: the API pages' links to it point there. */
  appOrigin = '',
) => {
  const handler = builtInAuth.handler;
  publicApi.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    exposeHeadRoute: false,
    bodyLimit: 64 * 1024,
    config: { access: 'built_in_auth' },
    handler: async (request, reply) => {
      const response = await handler(
        new Request(new URL(request.url, 'http://localhost'), {
          method: request.method,
          headers: forwardedHeaders(request),
          ...(request.body === undefined
            ? {}
            : {
                body:
                  typeof request.body === 'string' ? request.body : JSON.stringify(request.body),
              }),
        }),
      );
      return sendAuthResponse(reply, response);
    },
  });
  // Links already sent, and the Settings links the CLI prints, name the API. A web app served by
  // the API takes these paths itself.
  if (appOrigin) {
    for (const path of ['/reset-password', '/settings/:tab']) {
      publicApi.get(
        path,
        { exposeHeadRoute: false, config: { access: 'html_page' } },
        (request, reply) =>
          reply
            .headers({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
            .redirect(`${appOrigin}${request.url}`),
      );
    }
  }
  publicApi.get(
    '/members',
    { exposeHeadRoute: false, config: { access: 'html_page' } },
    (_request, reply) => sendMembersPage(reply, appOrigin, builtInAuth.social),
  );
};
