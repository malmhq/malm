import { afterEach, expect, test, vi } from 'vitest';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { previewSchema } from './evals/submission/submission.schema.ts';
import { accountIdentitySchema } from '@malm/contracts';
import { executionTrendSchema } from '@malm/eval-contracts';
import { requestApiJson } from './client.ts';

afterEach(() => vi.unstubAllEnvs());
const withResponse = async (
  body: string,
  work: (origin: string) => Promise<void>,
  observe?: (headers: IncomingHttpHeaders) => void,
) => {
  const server = createServer((request, response) => {
    observe?.(request.headers);
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    expect.assert(address && typeof address !== 'string');
    const origin = `http://127.0.0.1:${String(address.port)}`;
    await work(origin);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      }),
    );
  }
};

test.each(['{"private":"secret-value"}', 'secret-value invalid JSON'])(
  'an incompatible or malformed successful response reports the contract problem without leaking its body',
  async (body) => {
    vi.stubEnv('MALM_TRACEPARENT', undefined);
    await withResponse(body, async (origin) => {
      const error = await requestApiJson(
        { origin, key: 'fixture-only-key', path: '/v1/preview' },
        previewSchema,
        { method: 'POST', json: {} },
      ).catch((value: unknown) => value);
      expect(error).toMatchObject({
        code: 'API_RESPONSE_INVALID',
        message: 'The API response does not match this CLI’s required format.',
        retryable: false,
        details: { origin, path: '/v1/preview', method: 'POST' },
      });
      expect(JSON.stringify(error)).not.toContain('secret-value');
    });
  },
);

test.each([
  ['agents named a harness', '{"series":[{"kind":"claude"}]}', executionTrendSchema],
  [
    'the preview checked model names',
    '{"blockers":[{"code":"c","message":"m","hint":"h"}]}',
    previewSchema.pick({ blockers: true, models_not_checked: true }),
  ],
])('a server from before %s is reported as older', async (_, body, schema) => {
  vi.stubEnv('MALM_TRACEPARENT', undefined);
  await withResponse(body, async (origin) => {
    await expect(
      requestApiJson({ origin, key: 'fixture-only-key', path: '/v1/preview' }, schema),
    ).rejects.toMatchObject({
      code: 'API_RESPONSE_INVALID',
      message: 'The server is older than this CLI and must be upgraded.',
    });
  });
});

test('response fields this CLI does not know are dropped at any depth', async () => {
  vi.stubEnv('MALM_TRACEPARENT', undefined);
  const actor = { kind: 'api-key', id: 'fixture' };
  const organization = { id: '20000000-0000-4000-8000-000000000001', status: 'active' };
  await withResponse(
    JSON.stringify({
      actor: { ...actor, added: 1 },
      organization: { ...organization, added: [] },
      added: 'by a newer server',
    }),
    async (origin) => {
      expect(
        await requestApiJson(
          { origin, key: 'fixture-only-key', path: '/v1/me' },
          accountIdentitySchema,
        ),
      ).toStrictEqual({ actor, organization });
    },
  );
});

test('a matching successful response retains its validated contract', async () => {
  vi.stubEnv('MALM_TRACEPARENT', undefined);
  const identity = {
    actor: { kind: 'api-key', id: 'fixture' },
    organization: {
      id: '20000000-0000-4000-8000-000000000001',
      name: 'Fixture',
      status: 'active',
    },
  };
  await withResponse(JSON.stringify(identity), async (origin) => {
    expect(
      await requestApiJson(
        { origin, key: 'fixture-only-key', path: '/v1/me' },
        accountIdentitySchema,
      ),
    ).toStrictEqual(identity);
  });
});
