import { readFileSync, writeFileSync } from 'node:fs';
import { createObjectStore } from '@malm/object-storage';
import { expect, onTestFinished, test, vi } from 'vitest';
import { openDatabase } from '../database/connection.ts';
import { buildServers } from '../server.ts';
import { unusedBuiltIn } from '../auth/built-in/unused.fixture.ts';

vi.mock('../database/client.ts', () => ({ checkRuntimeRole: vi.fn() }));

const file = new URL('../../../../docs/site/reference/openapi.json', import.meta.url);

const servers = async () => {
  const pool = openDatabase('postgresql://unused:unused@127.0.0.1:1/unused');
  const app = await buildServers({
    ...unusedBuiltIn,
    pool,
    verifyBuiltInApiKey: () =>
      Promise.resolve({
        actor: { kind: 'api-key', id: 'key_fixture' },
        org_id: '20000000-0000-4000-8000-000000000001',
      }),
    storage: {
      store: createObjectStore({
        endpoint: 'http://127.0.0.1:9000',
        region: 'fixture',
        accessKeyId: 'fixture',
        secretAccessKey: 'fixture',
      }),
      bucket: 'private',
    },
    browserReport: {
      authenticate: () => Promise.resolve(undefined),
      canLinkToOrganization: () => Promise.resolve(false),
      reportsOrigin: 'http://127.0.0.1',
    },
  });
  onTestFinished(async () => {
    await Promise.all([app.publicApi.close(), app.privateApi.close()]);
    await app.telemetry.shutdown();
    await pool.$client.end();
  });
  return app;
};

test('docs/site/reference/openapi.json is the document the app generates', async () => {
  const { publicApi } = await servers();
  await publicApi.ready();
  const generated = `${JSON.stringify(publicApi.swagger(), null, 2)}\n`;
  if (process.env['OPENAPI_WRITE'] === '1') {
    writeFileSync(file, generated);
  }
  expect(readFileSync(file, 'utf8')).toBe(generated);
});

test('a request that fails its route schema answers INVALID_REQUEST with the field details', async () => {
  const { publicApi } = await servers();
  const response = await publicApi.inject({
    method: 'POST',
    url: '/v1/orgs/20000000-0000-4000-8000-000000000001/secrets',
    headers: { authorization: 'Bearer malm_fixture' },
    payload: {},
  });
  expect({ status: response.statusCode, body: response.json<unknown>() }).toStrictEqual({
    status: 400,
    body: {
      error: {
        code: 'INVALID_REQUEST',
        details: {
          fields: [
            {
              code: 'invalid_type',
              message: 'Invalid input: expected array, received undefined',
              path: ['destinations'],
            },
            {
              code: 'invalid_type',
              message: 'Invalid input: expected string, received undefined',
              path: ['name'],
            },
            {
              code: 'invalid_value',
              message: 'Invalid option: expected one of "trial"|"model"|"sandbox"|"plan"',
              path: ['use'],
            },
            {
              code: 'invalid_type',
              message: 'Invalid input: expected object, received undefined',
              path: ['auth'],
            },
          ],
        },
        hint: 'Correct the request fields or upload size indicated by this error before submitting again.',
        message: 'Request could not be processed.',
        request_id: 'req-1',
        retryable: false,
      },
    },
  });
});
