import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import fastify from 'fastify';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { authOptionsRoute } from '../auth/built-in/auth-options-route.ts';
import { flagClient, remoteFlag } from './remote-flag.ts';
import { serializerCompiler, validatorCompiler } from '../openapi/openapi.ts';
import type { ZodApp } from '../openapi/openapi.ts';

let isStalling = false;
const stalled: ServerResponse[] = [];
const flagService = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'application/json' });
  if (isStalling) {
    response.write('{"value":');
    stalled.push(response);
    return;
  }
  response.end('{"value":true}');
});
let endpoint = '';
beforeAll(async () => {
  await new Promise<void>((resolve) => {
    flagService.listen(0, '127.0.0.1', resolve);
  });
  const address = flagService.address();
  expect.assert(address !== null && typeof address === 'object');
  endpoint = `http://127.0.0.1:${String(address.port)}`;
});
afterAll(() => {
  flagService.closeAllConnections();
  flagService.close();
});

test('a flag service that stalls after its headers does not hold up sign-in', async () => {
  const onError = vi.fn<(message: string | undefined) => void>();
  const flag = remoteFlag(flagClient({ endpoint, timeoutMs: 200 }), 'billing-page', onError);
  const app = fastify();
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  authOptionsRoute(app.withTypeProvider() satisfies ZodApp, {}, flag);
  const billing = async () => {
    const response = await app.inject('/v1/public/auth-options');
    return response.json<{ billing: boolean }>().billing;
  };
  expect(await billing()).toBe(true);

  isStalling = true;
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 30_000);
  // The last answer, once the limit passes.
  expect(await billing()).toBe(true);
  expect(onError).toHaveBeenCalledTimes(1);

  // A late answer changes nothing, and the next read works.
  stalled[0]?.end('false}');
  isStalling = false;
  expect(await billing()).toBe(true);
  clock.mockReturnValue(now + 60_000);
  expect(await billing()).toBe(true);
  expect(onError).toHaveBeenCalledTimes(1);
  clock.mockRestore();
  await app.close();
}, 5000);
