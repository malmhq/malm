import { openDatabase } from './database/connection.ts';
import type { Transaction } from './database/connection.ts';
import type { Organization } from '@malm/contracts';
import { createObjectStore } from '@malm/object-storage';
import { beforeEach, expect, onTestFinished, test, vi } from 'vitest';
import { buildServers } from './server.ts';
import { unusedBuiltIn } from './auth/built-in/unused.fixture.ts';
import { tenantClient } from './database/tenant-client.fixture.ts';

const mocks = vi.hoisted(() => ({
  checkRuntimeRole: vi.fn(),
  inOrganization: vi.fn(),
  createInputPlan: vi.fn(),
  readExecutionEvaluationId: vi.fn(),
}));

vi.mock('./database/client.ts', () => ({
  checkRuntimeRole: mocks.checkRuntimeRole,
  inOrganization: mocks.inOrganization,
  inOrganizationWrite: mocks.inOrganization,
}));
vi.mock('./evals/executions/records.ts', async (importOriginal) => ({
  ...(await importOriginal()),
  readExecutionEvaluationId: mocks.readExecutionEvaluationId,
}));
vi.mock('./evals/inputs/service.ts', async (importOriginal) => ({
  ...(await importOriginal()),
  createInputPlan: mocks.createInputPlan,
}));

const org = '20000000-0000-4000-8000-000000000001';
const evaluation = '20000000-0000-4000-8000-000000000002';
const bucket = 'private-bucket';
const organization: Organization = {
  id: org,
  status: 'active',
};
const store = createObjectStore({
  endpoint: 'http://127.0.0.1:9000',
  region: 'fixture',
  accessKeyId: 'fixture',
  secretAccessKey: 'fixture',
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.readExecutionEvaluationId.mockResolvedValue(evaluation);
});

const servers = async () => {
  mocks.inOrganization.mockImplementation(
    (
      _pool: unknown,
      _principal: unknown,
      work: (client: Transaction, tenant: Organization) => Promise<unknown>,
    ) => work(tenantClient(), organization),
  );
  const pool = openDatabase('postgresql://unused:unused@127.0.0.1:1/unused');
  const verifyBuiltInApiKey = vi.fn(() =>
    Promise.resolve({
      actor: { kind: 'api-key' as const, id: 'key_builtin' },
      org_id: organization.id,
    }),
  );
  const app = await buildServers({
    ...unusedBuiltIn,
    pool,
    verifyBuiltInApiKey,
    storage: { store, bucket },
  });
  onTestFinished(async () => {
    await Promise.all([app.publicApi.close(), app.privateApi.close()]);
    await app.telemetry.shutdown();
    await pool.$client.end();
  });
  return app;
};

/** A valid input plan whose serialized body lands just under the 1 MiB default. */
const boundaryInputPlan = () => {
  const files = Array.from({ length: 3200 }, (_, index) => ({
    path: `f${'x'.repeat(200)}${String(index).padStart(4, '0')}`,
    bytes: 0,
    sha256: '0'.repeat(64),
  }));
  return { expected_revision: 1, files };
};

test('an input plan body over 1 MiB is refused before parsing', async () => {
  const { publicApi } = await servers();
  const response = await publicApi.inject({
    method: 'POST',
    url: `/v1/orgs/${org}/evaluations/${evaluation}/uploads`,
    headers: { 'content-type': 'application/json', authorization: 'Bearer malm_fixture' },
    payload: JSON.stringify({ padding: 'a'.repeat(2 * 1024 ** 2) }),
  });
  expect({
    status: response.statusCode,
    code: response.json<{ error: { code: string } }>().error.code,
  }).toStrictEqual({ status: 413, code: 'PAYLOAD_TOO_LARGE' });
  expect(mocks.createInputPlan).not.toHaveBeenCalled();
});

test('an input plan just under 1 MiB is admitted, not refused', async () => {
  mocks.createInputPlan.mockResolvedValue({ id: 'plan-fixture' });
  const { publicApi } = await servers();
  const plan = boundaryInputPlan();
  const bytes = Buffer.byteLength(JSON.stringify(plan));
  expect(bytes).toBeGreaterThan(512 * 1024);
  expect(bytes).toBeLessThan(1024 ** 2);

  const response = await publicApi.inject({
    method: 'POST',
    url: `/v1/orgs/${org}/evaluations/${evaluation}/uploads`,
    headers: { 'content-type': 'application/json', authorization: 'Bearer malm_fixture' },
    payload: JSON.stringify(plan),
  });
  expect(response.statusCode).toBe(201);
  expect(response.json()).toStrictEqual({ id: 'plan-fixture' });
  expect(mocks.createInputPlan).toHaveBeenCalledTimes(1);
});
