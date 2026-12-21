import { extname } from 'node:path';
import fastifyStatic from '@fastify/static';
import { ApiError } from '@malm/contracts';
import type { FastifyInstance } from 'fastify';

/** Paths the API owns: they never fall back to the web app. */
const apiPath = /^(v1|api\/auth|health)(\/|$)/u;

/** The same framing and sniffing headers the API's own pages set (`auth/built-in/page-shell.ts`). */
const appHeaders = {
  'x-frame-options': 'DENY',
  'content-security-policy': "frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
};

/** Serves the built web app: files by path, `index.html` for any other page route, and `/config.json`. */
export const serveWebApp = async (publicApi: FastifyInstance, root: string | undefined) => {
  if (root === undefined) {
    return;
  }
  await publicApi.register(fastifyStatic, { root, serve: false });
  // The API address is the same origin; the web app reads a missing address that way.
  publicApi.get('/config.json', { config: { access: 'web_app' } }, (_request, reply) =>
    reply.headers(appHeaders).send({}),
  );
  publicApi.get<{ Params: { '*': string } }>(
    '/*',
    { config: { access: 'web_app' } },
    (request, reply) => {
      const path = request.params['*'];
      if (apiPath.test(path)) {
        throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Resource not found.' });
      }
      // A path with an extension is a file: a missing one is a 404, not the app.
      return reply.headers(appHeaders).sendFile(extname(path) === '' ? 'index.html' : path);
    },
  );
};
