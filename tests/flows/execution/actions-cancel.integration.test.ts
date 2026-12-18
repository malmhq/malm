import { describe, expect, test } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { executionSchema } from '@malm/eval-contracts';
import { inOrganization } from '../../../apps/api/src/database/client.ts';
import { attempts } from '../../../apps/api/src/evals/database/tables/attempts.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import {
  evaluation,
  executeWork,
  id,
  org,
  other,
  otherKey,
  trial,
  useActionsSuite,
} from './actions.fixture.ts';

describe.skipIf(!dbUrl)('execution cancel through HTTP and PostgreSQL', () => {
  const suite = useActionsSuite();
  const { post, insertExecution, stored, storedCancel, expectError } = suite;
  describe('cancel', () => {
    const cancellation = (execution: string, key?: string) =>
      post(`/v1/orgs/${org}/executions/${execution}/cancel`, {}, key);

    test.each([
      { status: 'queued', number: 10, materialized: false, ended: 'cancelled', work: 'cancelled' },
      { status: 'preparing', number: 11, materialized: true, ended: 'stopping', work: 'started' },
      { status: 'running', number: 12, materialized: true, ended: 'stopping', work: 'started' },
    ] as const)('a $status execution ends $ended', async (row) => {
      const { status, materialized, ended, work } = row;
      const execution = id(row.number);
      const request = id(row.number + 100);
      await insertExecution({
        execution,
        request,
        status,
        materialized,
        state: status === 'queued' ? 'queued' : 'started',
      });

      const response = await cancellation(execution);
      expect(response.statusCode).toBe(200);
      const result = executionSchema.parse(response.json());
      expect(result).toStrictEqual(await stored(execution));
      expect({
        status: result.status,
        work_request: result.work_request,
        cancel_requested_at: result.cancel_requested_at,
      }).toStrictEqual({
        status: ended,
        work_request: executeWork(evaluation, request, work),
        cancel_requested_at: result.cancel_requested_at,
      });
      expect.assert(result.cancel_requested_at);
      expect(await storedCancel(execution)).toStrictEqual({
        cancel_requested_at: new Date(result.cancel_requested_at),
        cancel_requested_by_kind: 'api-key',
        cancel_requested_by_id: 'key_test',
      });
    });

    test('a replayed cancel keeps the first request time', async () => {
      const execution = id(13);
      await insertExecution({ execution, request: id(113), status: 'queued', materialized: false });
      const first = await cancellation(execution);
      expect(first.statusCode).toBe(200);
      const recorded = executionSchema.parse(first.json()).cancel_requested_at;

      const replay = await cancellation(execution);
      expect(replay.statusCode).toBe(200);
      const result = executionSchema.parse(replay.json());
      expect(result).toStrictEqual(await stored(execution));
      expect(result.status).toBe('cancelled');
      expect(result.cancel_requested_at).toBe(recorded);
      expect((await stored(execution)).cancel_requested_at).toBe(recorded);
    });

    test('a terminal execution is returned unchanged', async () => {
      const execution = id(14);
      await insertExecution({
        execution,
        request: id(114),
        status: 'completed',
        state: 'finished',
      });
      const before = await stored(execution);
      const response = await cancellation(execution);
      expect(response.statusCode).toBe(200);
      expect(executionSchema.parse(response.json())).toStrictEqual(before);
      expect(await stored(execution)).toStrictEqual(before);
    });

    test('cancelling a completed execution still stops its running analysis and says so', async () => {
      const execution = id(90);
      await insertExecution({
        execution,
        request: id(190),
        status: 'completed',
        state: 'finished',
      });
      await suite.admin.execute(sql`INSERT INTO malm.analyses(org_id,execution_id,request_id,
        request_sha256,source,reviewer_index,reviewer_agent,status)
        VALUES (${org}::uuid,${execution}::uuid,${id(290)}::uuid,${'a'.repeat(64)},
          ${'{"kind":"baseline"}'}::jsonb,0,${'{}'}::jsonb,'running')`);
      const response = await cancellation(execution);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        status: 'completed',
        analysis_cancel_requested: true,
      });
      const [row] = (
        await suite.admin.execute(
          sql`SELECT cancel_requested_at IS NOT NULL AS cancel_requested FROM malm.analyses WHERE execution_id=${execution}::uuid`,
        )
      ).rows;
      expect(row).toStrictEqual({ cancel_requested: true });
    });

    test('a rerun of an execution cancelled before preparation finished says there is nothing to rerun', async () => {
      const execution = id(17);
      const report = await insertExecution({
        execution,
        request: id(117),
        status: 'cancelled',
        report: true,
        state: 'finished',
      });
      expect.assert(report);
      const before = await stored(execution);
      const response = await post(`/v1/orgs/${org}/executions/${execution}/rerun`, {
        request_id: id(217),
        expected_revision: 1,
        baseline_sha256: report.ref.sha256,
        trials: [{ trial_id: trial.trial_id, attempt: 1 }],
      });
      expectError(response, {
        status: 409,
        code: 'EXECUTION_RERUN_NOT_PREPARED',
        message: 'This execution ended before preparation finished, so there is nothing to rerun.',
        hint: 'Run `malm eval execute` again to start a new execution.',
      });
      expect(await stored(execution)).toStrictEqual(before);
    });

    test('a cancel without held work cancels the execution and its queued attempts', async () => {
      const execution = id(16);
      const request = id(116);
      await insertExecution({
        execution,
        request,
        status: 'queued',
        selectionManifest: false,
        queuedAttempt: true,
      });

      const response = await cancellation(execution);
      expect(response.statusCode).toBe(200);
      const result = executionSchema.parse(response.json());
      expect(result).toStrictEqual(await stored(execution));
      expect({
        status: result.status,
        work_request: result.work_request,
      }).toStrictEqual({
        status: 'cancelled',
        work_request: executeWork(evaluation, request, 'cancelled'),
      });
      expect.assert(result.cancel_requested_at);
      expect(await storedCancel(execution)).toStrictEqual({
        cancel_requested_at: new Date(result.cancel_requested_at),
        cancel_requested_by_kind: 'api-key',
        cancel_requested_by_id: 'key_test',
      });
      const [attempt] = await suite.admin
        .select({
          status: attempts.status,
          released: sql<boolean>`released_at IS NOT NULL`,
        })
        .from(attempts)
        .where(
          and(
            eq(attempts.org_id, org),
            eq(attempts.execution_id, execution),
            eq(attempts.trial_id, trial.trial_id),
          ),
        );
      expect(attempt).toStrictEqual({ status: 'cancelled', released: true });
    });

    test("another organization cannot cancel this organization's execution", async () => {
      const execution = id(15);
      await insertExecution({ execution, request: id(115), status: 'queued', materialized: false });
      const response = await post(`/v1/orgs/${other}/executions/${execution}/cancel`, {}, otherKey);
      expectError(response, {
        status: 404,
        code: 'NOT_FOUND',
        message: 'Execution not found.',
        hint: 'Check the resource ID within the selected organization.',
      });
      await inOrganization(
        suite.api,
        { actor: { kind: 'api-key', id: 'key_other' }, org_id: other },
        async (client) => {
          expect(
            (
              await client.execute(
                sql`UPDATE malm.executions SET updated_at=now() WHERE id=${execution} RETURNING id`,
              )
            ).rows,
          ).toStrictEqual([]);
          expect(
            (await client.execute(sql`SELECT id FROM malm.executions WHERE id=${execution}`)).rows,
          ).toStrictEqual([]);
        },
      );
      expect((await stored(execution)).status).toBe('queued');
    });
  });
});
