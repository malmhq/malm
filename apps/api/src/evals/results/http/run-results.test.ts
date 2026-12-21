import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { ApiError, apiErrorResponseSchema, parseJson } from '@malm/contracts';
import { createObjectStore } from '@malm/object-storage';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { openDatabase } from '../../../database/connection.ts';
import type { Transaction } from '../../../database/connection.ts';
import { buildServers } from '../../../server.ts';
import { unusedBuiltIn } from '../../../auth/built-in/unused.fixture.ts';
import { tenantClient } from '../../../database/tenant-client.fixture.ts';

const mocks = vi.hoisted(() => ({
  checkRuntimeRole: vi.fn(),
  inOrganization: vi.fn(),
  readControllerExecutionResultRow: vi.fn(),
  readControllerExecutionCheckpoint: vi.fn(),
  readExecutionEvaluationId: vi.fn(),
}));

vi.mock('../../../database/client.ts', () => ({
  checkRuntimeRole: mocks.checkRuntimeRole,
  inOrganization: mocks.inOrganization,
  inOrganizationWrite: mocks.inOrganization,
}));
vi.mock('../controller-execution.ts', async (importOriginal) => ({
  ...(await importOriginal()),
  readControllerExecutionResultRow: mocks.readControllerExecutionResultRow,
  readControllerExecutionCheckpoint: mocks.readControllerExecutionCheckpoint,
}));
vi.mock('../../executions/records.ts', async (importOriginal) => ({
  ...(await importOriginal()),
  readExecutionEvaluationId: mocks.readExecutionEvaluationId,
}));

const org = '20000000-0000-4000-8000-000000000001';
const otherOrg = '20000000-0000-4000-8000-000000000009';
const evaluation = '20000000-0000-4000-8000-000000000002';
const execution = '20000000-0000-4000-8000-000000000003';
const trial = 'scenario-0-agent-0-repeat-1';
const prefix = `orgs/${org}/executions/${execution}/`;
const sha = 'd'.repeat(64);
const etag = `"${sha}"`;
const trialUrl = `/v1/orgs/${org}/executions/${execution}/traces/${trial}`;
const resultsUrl = `/v1/orgs/${org}/executions/${execution}/results`;
const member = { authorization: 'Bearer malm_member' };
const outsider = { authorization: 'Bearer malm_outsider' };

const pool = openDatabase('postgresql://unused:unused@127.0.0.1:1/unused');
const store = createObjectStore({
  endpoint: 'http://127.0.0.1:9000',
  region: 'fixture',
  accessKeyId: 'fixture',
  secretAccessKey: 'fixture',
});
const readJson = vi.spyOn(store, 'readJson');
const readVerified = vi.spyOn(store, 'readVerified');
const execute = vi.spyOn(pool, 'execute');
const copyRows = (rows: Record<string, unknown>[]) =>
  execute.mockResolvedValue({ rows, rowCount: rows.length, command: 'SELECT', oid: 0, fields: [] });
let servers: Awaited<ReturnType<typeof buildServers>>;
let traceExample: unknown;

const get = (url: string, headers: Record<string, string> = {}) =>
  servers.publicApi.inject({ method: 'GET', url, headers });
const errorOf = (response: { json: () => unknown }) =>
  apiErrorResponseSchema.parse(response.json()).error;

beforeAll(async () => {
  traceExample = parseJson(
    await readFile(
      new URL(
        '../../../../../../packages/eval-contracts/src/results/examples/evaluation-trace.json',
        import.meta.url,
      ),
      'utf8',
    ),
  );
  mocks.checkRuntimeRole.mockResolvedValue(undefined);
  mocks.inOrganization.mockImplementation(
    (
      _pool: unknown,
      _principal: unknown,
      work: (client: Transaction, tenant: unknown) => unknown,
    ) => work(tenantClient(), { id: org, status: 'active' }),
  );
  servers = await buildServers({
    ...unusedBuiltIn,
    pool,
    verifyBuiltInApiKey: (secret) => {
      if (secret === 'malm_member' || secret === 'malm_outsider') {
        return Promise.resolve({
          actor: { kind: 'api-key', id: secret },
          org_id: secret === 'malm_member' ? org : otherOrg,
        });
      }
      return Promise.reject(
        new ApiError({ status: 401, code: 'ORG_API_KEY_INVALID', message: 'Invalid.' }),
      );
    },
    storage: { store, bucket: 'executions' },
    publicationBucket: 'copies',
    webApp: {
      origin: 'http://web.test',
      apiOrigin: 'http://api.test',
      verifySession: (headers, orgId) => {
        const cookie = headers.get('cookie');
        if (cookie === 'session=member' || cookie === 'session=outsider') {
          if (cookie === 'session=outsider') {
            return Promise.reject(
              new ApiError({
                status: 403,
                code: 'ORG_MEMBERSHIP_REQUIRED',
                message: 'Not a member.',
              }),
            );
          }
          return Promise.resolve({
            actor: { kind: 'user', id: 'user-1' },
            org_id: orgId ?? org,
            oauth_role: 'member',
            member_role: 'member',
          });
        }
        return Promise.reject(
          new ApiError({ status: 401, code: 'ORG_API_KEY_INVALID', message: 'Sign in.' }),
        );
      },
    },
  });
});

afterAll(async () => {
  await Promise.all([servers.publicApi.close(), servers.privateApi.close()]);
  await servers.telemetry.shutdown();
  await pool.$client.end();
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readExecutionEvaluationId.mockResolvedValue(evaluation);
  mocks.readControllerExecutionResultRow.mockResolvedValue({ prefix });
  mocks.readControllerExecutionCheckpoint.mockResolvedValue({
    files: [{ path: `traces/${trial}.json`, bytes: 1, sha256: sha }],
  });
  readVerified.mockImplementation(() =>
    Promise.resolve(Readable.from([Buffer.from(JSON.stringify(traceExample))])),
  );
  readJson.mockImplementation(() => Promise.resolve(traceExample));
  copyRows([]);
});

test('a member reads the stored trace with a validator and gets 304 on a match', async () => {
  const response = await get(trialUrl, member);

  expect(response.statusCode).toBe(200);
  expect(response.headers['cache-control']).toBe('private, no-cache');
  expect(response.headers['etag']).toBe(etag);
  expect(response.json()).toStrictEqual(traceExample);
  expect(execute).not.toHaveBeenCalled();

  const cached = await get(trialUrl, { ...member, 'if-none-match': etag });
  expect(cached.statusCode).toBe(304);
  expect(cached.body).toBe('');
});

test('a member whose run has no such trace gets the trace 404', async () => {
  mocks.readControllerExecutionCheckpoint.mockResolvedValue({ files: [] });

  const response = await get(trialUrl, member);

  expect(response.statusCode).toBe(404);
  expect(errorOf(response).code).toBe('EXECUTION_TRACE_NOT_FOUND');
});

test('a member whose run has no results gets the results 404', async () => {
  mocks.readControllerExecutionResultRow.mockResolvedValue(null);

  const response = await get(resultsUrl, member);

  expect(response.statusCode).toBe(404);
  expect(errorOf(response).code).toBe('EXECUTION_RESULTS_NOT_FOUND');
});

test.each([
  ['no credential', {}],
  ['a member of another organization', outsider],
])('%s reads a private run as the same 404', async (_name, headers) => {
  const response = await get(resultsUrl, headers);

  expect(response.statusCode).toBe(404);
  expect(response.headers['cache-control']).toBe('private, no-cache');
  expect(errorOf(response).code).toBe('EXECUTION_RESULTS_NOT_FOUND');
  expect(mocks.inOrganization).not.toHaveBeenCalled();
  expect(readVerified).not.toHaveBeenCalled();
});

test.each([
  ['no credential', {}],
  ['a member of another organization', outsider],
])('%s reads a public run from the copy only', async (_name, headers) => {
  copyRows([{ copy_prefix: prefix }]);

  const response = await get(trialUrl, headers);

  expect(response.statusCode).toBe(200);
  expect(response.json()).toStrictEqual(traceExample);
  expect(readJson.mock.calls[0]?.[0]).toStrictEqual({
    bucket: 'copies',
    key: `${prefix}traces/${trial}.json`,
  });
  expect(mocks.inOrganization).not.toHaveBeenCalled();
  expect(readVerified).not.toHaveBeenCalled();
});

test.each([
  ['results', resultsUrl, 'results.json'],
  ['trace', trialUrl, `traces/${trial}.json`],
])(
  'a signed-in member reads a private run %s with the session cookie alone',
  async (_name, url, path) => {
    const stored = path === 'results.json' ? { stored: 'results' } : traceExample;
    mocks.readControllerExecutionCheckpoint.mockResolvedValue({
      files: [{ path, bytes: 1, sha256: sha }],
    });
    readVerified.mockImplementation(() =>
      Promise.resolve(Readable.from([Buffer.from(JSON.stringify(stored))])),
    );

    const response = await get(url, { cookie: 'session=member' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toStrictEqual(stored);
    expect(execute).not.toHaveBeenCalled();
  },
);

test.each([
  ['a signed-in non-member', 'session=outsider'],
  ['a stale cookie', 'session=expired'],
])('%s still gets the private run 404', async (_name, cookie) => {
  const response = await get(resultsUrl, { cookie });

  expect(response.statusCode).toBe(404);
  expect(errorOf(response).code).toBe('EXECUTION_RESULTS_NOT_FOUND');
  expect(readVerified).not.toHaveBeenCalled();
});

test('a signed-in non-member still reads the public copy', async () => {
  copyRows([{ copy_prefix: prefix }]);

  const response = await get(trialUrl, { cookie: 'session=outsider' });

  expect(response.statusCode).toBe(200);
  expect(response.json()).toStrictEqual(traceExample);
});

test('a copy row outside the run prefix is not read', async () => {
  copyRows([{ copy_prefix: `orgs/${otherOrg}/executions/${execution}/` }]);

  expect((await get(trialUrl)).statusCode).toBe(404);
  expect(readJson).not.toHaveBeenCalled();
});

test.each(['..%2F..%2Fresults', 'a.b'])('trial id %s is refused', async (bad) => {
  const response = await get(`/v1/orgs/${org}/executions/${execution}/traces/${bad}`, member);

  expect(response.statusCode).toBe(400);
  expect(readVerified).not.toHaveBeenCalled();
  expect(readJson).not.toHaveBeenCalled();
});

test('a bad credential on these routes is refused, and other routes still need one', async () => {
  expect((await get(resultsUrl, { authorization: 'Bearer malm_bad' })).statusCode).toBe(401);
  expect((await get(`/v1/orgs/${org}/executions/${execution}/report`)).statusCode).toBe(401);
});
