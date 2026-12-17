import Fastify from 'fastify';
import { organizationSchema } from '@malm/contracts';
import { openDatabase, type Transaction } from '../../../database/connection.ts';
import { statusDetailExecutionSchema } from '../history/status.schema.ts';
import { createObjectStore } from '@malm/object-storage';
import { NodePgSession, NodePgTransaction } from 'drizzle-orm/node-postgres';
import { PgDialect } from 'drizzle-orm/pg-core';
import { afterAll, expect, test, vi } from 'vitest';

const records = vi.hoisted(() => ({
  readExecutionEvaluationId: vi.fn(),
  readExecutionRow: vi.fn(),
}));
vi.mock('../records.ts', async (importOriginal) => ({
  ...(await importOriginal()),
  readExecutionEvaluationId: records.readExecutionEvaluationId,
  readExecutionRow: records.readExecutionRow,
}));
import { executionRoutes } from './routes.ts';

const org = '20000000-0000-4000-8000-000000000001';
const evaluation = '20000000-0000-4000-8000-000000000002';
const execution = '20000000-0000-4000-8000-000000000003';
const request = '20000000-0000-4000-8000-000000000004';
const organization = organizationSchema.parse({ id: org, status: 'active' });
const store = createObjectStore({
  endpoint: 'http://127.0.0.1:9000',
  region: 'fixture',
  accessKeyId: 'fixture',
  secretAccessKey: 'fixture',
});
// An unconnected transaction keeps the query boundary real; each read is stubbed below.
const pool = openDatabase('postgresql://fixture@127.0.0.1:1/malm');
const dialect = new PgDialect();
const client: Transaction = new NodePgTransaction(
  dialect,
  new NodePgSession(pool.$client, dialect, undefined),
  undefined,
);
afterAll(async () => {
  await pool.$client.end();
});
const rows = (result: Record<string, unknown>[]) => ({
  command: 'SELECT',
  rowCount: result.length,
  oid: 0,
  rows: result,
  fields: [],
});

const queued = statusDetailExecutionSchema.parse({
  id: execution,
  org_id: org,
  evaluation_id: evaluation,
  status: 'queued',
  cancel_requested_at: null,
  selected_trials: [],
  work_request: {
    request_id: request,
    request_hash: 'f'.repeat(64),
    action_revision: 1,
    state: 'queued',
    requested_by: { kind: 'api-key', id: 'fixture-key' },
    requested_at: '2026-01-01T00:00:00.000Z',
    action: 'execute',
  },
});

test('an execution read returns the status object for a queued execution before the controller observes it', async () => {
  records.readExecutionEvaluationId.mockResolvedValue(evaluation);
  records.readExecutionRow.mockResolvedValue(queued);
  vi.spyOn(client, 'execute')
    .mockResolvedValueOnce(rows([]))
    .mockResolvedValueOnce(rows([]))
    // The controller has not written its first execution_states row yet.
    .mockResolvedValueOnce(rows([]))
    // No analysis exists yet, so the latest-analysis read finds none.
    .mockResolvedValueOnce(rows([]))
    .mockResolvedValueOnce(rows([]));
  const api = Fastify();
  executionRoutes(api, {
    refusedSandboxProviders: [],
    withTenant: (_request, work) =>
      work(client, organization, {
        kind: 'api-key',
        id: 'fixture-key',
      }),
    store,
    bucket: 'fixture-bucket',
  });
  await api.ready();
  try {
    const response = await api.inject({
      method: 'GET',
      url: `/v1/orgs/${org}/executions/${execution}`,
    });
    expect(response.statusCode).toBe(200);
    const { stage, stages, verdict, failure, ...rest } = response.json<Record<string, unknown>>();
    expect({ stage, stages, verdict, failure }).toStrictEqual({
      stage: 'trials',
      stages: {
        trials: { state: 'not_started', done: 0, total: 0, failed: 0 },
        review: { state: 'not_started', done: 0, total: 0, failed: 0 },
        analysis: { state: 'not_started', done: 0, total: 0, failed: 0 },
      },
      verdict: null,
      failure: null,
    });
    expect(rest).toMatchObject({
      status: 'queued',
      status_detail: { stage: 'queued', observed_at: null, total: 0 },
    });
    expect(rest).not.toHaveProperty('progress');
  } finally {
    await api.close();
  }
});

test('an execution list row is the brief status: id, evaluation, status, stage, verdict, created_at', async () => {
  records.readExecutionRow.mockResolvedValue(queued);
  const createdAt = '2026-01-01T00:00:00.000Z';
  vi.spyOn(client, 'execute')
    .mockResolvedValueOnce(
      rows([{ id: execution, evaluation_id: evaluation, created_at: createdAt }]),
    )
    .mockResolvedValueOnce(rows([]))
    .mockResolvedValueOnce(rows([]))
    .mockResolvedValueOnce(rows([]))
    .mockResolvedValueOnce(rows([]))
    .mockResolvedValueOnce(rows([]));
  const api = Fastify();
  executionRoutes(api, {
    refusedSandboxProviders: [],
    withTenant: (_request, work) =>
      work(client, organization, { kind: 'api-key', id: 'fixture-key' }),
    store,
    bucket: 'fixture-bucket',
  });
  await api.ready();
  try {
    const response = await api.inject({ method: 'GET', url: `/v1/orgs/${org}/executions` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toStrictEqual({
      items: [
        {
          id: execution,
          evaluation_id: evaluation,
          status: 'queued',
          stage: 'trials',
          verdict: null,
          created_at: createdAt,
        },
      ],
      next_cursor: null,
    });
  } finally {
    await api.close();
  }
});
