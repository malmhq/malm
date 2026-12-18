import { readFileSync, writeFileSync } from 'node:fs';
import { createObjectStore } from '@malm/object-storage';
import { expect, test, vi } from 'vitest';
import { openDatabase } from '../database/connection.ts';
import { buildServers } from '../server.ts';
import { unusedBuiltIn } from '../auth/built-in/unused.fixture.ts';
import { buildOpenApi } from './document.ts';
import { routeDescriptions } from './routes.ts';

const registered: { method: string; url: string; access: string }[] = [];
vi.mock('../database/client.ts', () => ({ checkRuntimeRole: vi.fn() }));
// The route hook sees every route as it is registered; record them and skip the real check.
vi.mock('../request-handling/route-access.ts', () => ({
  assertRouteAccess: (
    _listener: string,
    route: { method: string | string[]; url: string; config?: { access?: string } },
  ) => {
    for (const method of [route.method].flat()) {
      registered.push({ method, url: route.url, access: route.config?.access ?? '' });
    }
  },
}));

const file = new URL('../../../../docs/site/reference/openapi.json', import.meta.url);

test('docs/site/reference/openapi.json describes every /v1 route', async () => {
  const pool = openDatabase('postgresql://unused:unused@127.0.0.1:1/unused');
  const app = await buildServers({
    ...unusedBuiltIn,
    pool,
    storage: {
      store: createObjectStore({
        endpoint: 'http://127.0.0.1:9000',
        region: 'fixture',
        accessKeyId: 'fixture',
        secretAccessKey: 'fixture',
      }),
      bucket: 'private',
    },
    publication: { bucket: 'public' },
    browserReport: {
      authenticate: () => Promise.resolve(undefined),
      canLinkToOrganization: () => Promise.resolve(false),
      reportsOrigin: 'http://127.0.0.1',
    },
  });
  await Promise.all([app.publicApi.close(), app.privateApi.close()]);
  await app.telemetry.shutdown();
  await pool.$client.end();

  const routes = registered.filter(
    (route) => route.url.startsWith('/v1/') && route.method !== 'HEAD',
  );
  expect(routes.map((route) => `${route.method} ${route.url}`).toSorted()).toStrictEqual(
    Object.keys(routeDescriptions).toSorted(),
  );
  const generated = `${JSON.stringify(buildOpenApi(routes), null, 2)}\n`;
  if (process.env['OPENAPI_WRITE'] === '1') {
    writeFileSync(file, generated);
  }
  expect(readFileSync(file, 'utf8')).toBe(generated);
});
