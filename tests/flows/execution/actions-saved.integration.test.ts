import { describe, expect, test } from 'vitest';
import { executionSchema, savedRequestHash } from '@malm/eval-contracts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { evaluation, id, org, trial, useActionsSuite } from './actions.fixture.ts';

describe.skipIf(!dbUrl)('saved execution actions through HTTP and PostgreSQL', () => {
  const suite = useActionsSuite();
  const { post, insertExecution, stored, expectError } = suite;
  describe('saved actions', () => {
    const gradeBody = (baseline: string, request: string) => ({
      request_id: request,
      expected_revision: 1,
      baseline_sha256: baseline,
      trials: [{ trial_id: trial.trial_id, attempt: 1 }],
    });

    test('grades a saved execution and replays the same request idempotently', async () => {
      const execution = id(20),
        request = id(120),
        executeRequest = id(220);
      const report = await insertExecution({
        execution,
        request: executeRequest,
        status: 'completed',
        report: true,
        state: 'finished',
      });
      expect.assert(report);
      const body = gradeBody(report.ref.sha256, request);
      const path = `/v1/orgs/${org}/executions/${execution}/grade`;

      const accepted = await post(path, body);
      expect(accepted.statusCode, accepted.body).toBe(202);
      const result = executionSchema.parse(accepted.json());
      expect(result).toStrictEqual(await stored(execution));
      expect(result.status).toBe('queued');
      expect.assert(result.work_request.action === 'grade');
      const work = result.work_request;
      const [revision] = work.grading_revisions;
      expect.assert(revision);
      expect(work).toStrictEqual({
        action: 'grade',
        action_revision: 2,
        request_id: request,
        request_hash: savedRequestHash(
          'grade',
          { orgId: org, evaluationId: evaluation, executionId: execution },
          body,
        ),
        state: 'queued',
        requested_by: { kind: 'api-key', id: 'key_test' },
        requested_at: work.requested_at,
        // Minted per request by the API telemetry span; executionSchema already checks its W3C format.
        traceparent: work.traceparent,
        baseline: { manifest_sha256: report.ref.sha256, checkpoint: report.ref },
        grading_revisions: [
          {
            trial_id: trial.trial_id,
            attempt: 1,
            grade_id: revision.grade_id,
            created_at: work.requested_at,
          },
        ],
      });
      expect(result.resources).toStrictEqual({
        concurrency: 1,
        cpu_millis: 500,
        memory_mib: 768,
        disk_mib: 256,
        pids: 192,
        timeout_seconds: 0,
      });
      expect(revision.grade_id).toMatch(/^[0-9a-f-]{36}$/u);

      const replay = await post(path, body);
      expect(replay.statusCode, replay.body).toBe(200);
      expect(executionSchema.parse(replay.json())).toStrictEqual(result);
      expect(await stored(execution)).toStrictEqual(result);
    });

    test('rejects a different body under an accepted saved request id', async () => {
      const execution = id(26),
        request = id(126),
        executeRequest = id(226);
      const report = await insertExecution({
        execution,
        request: executeRequest,
        status: 'completed',
        report: true,
        state: 'finished',
      });
      expect.assert(report);
      const path = `/v1/orgs/${org}/executions/${execution}/grade`;
      expect((await post(path, gradeBody(report.ref.sha256, request))).statusCode).toBe(202);
      const accepted = await stored(execution);

      const conflict = await post(path, gradeBody('f'.repeat(64), request));
      expectError(conflict, {
        status: 409,
        code: 'EXECUTION_REQUEST_CONFLICT',
        message: 'Request ID already belongs to different work.',
        hint: 'Read the current resource and revision, then reconcile the same request before changing it.',
      });
      expect(await stored(execution)).toStrictEqual(accepted);
    });

    test('renders a saved execution and replays the same request idempotently', async () => {
      const execution = id(21),
        request = id(121),
        executeRequest = id(221);
      const report = await insertExecution({
        execution,
        request: executeRequest,
        status: 'completed',
        report: true,
        state: 'finished',
      });
      expect.assert(report);
      const body = { ...gradeBody(report.ref.sha256, request), trials: [] };
      const path = `/v1/orgs/${org}/executions/${execution}/render`;

      const accepted = await post(path, body);
      expect(accepted.statusCode, accepted.body).toBe(202);
      const result = executionSchema.parse(accepted.json());
      expect(result).toStrictEqual(await stored(execution));
      expect(result.status).toBe('queued');
      expect.assert(result.work_request.action === 'render');
      const work = result.work_request;
      expect(work).toStrictEqual({
        action: 'render',
        action_revision: 2,
        request_id: request,
        request_hash: savedRequestHash(
          'render',
          { orgId: org, evaluationId: evaluation, executionId: execution },
          body,
        ),
        state: 'queued',
        requested_by: { kind: 'api-key', id: 'key_test' },
        requested_at: work.requested_at,
        // Minted per request by the API telemetry span; executionSchema already checks its W3C format.
        traceparent: work.traceparent,
        baseline: { manifest_sha256: report.ref.sha256, checkpoint: report.ref },
        grading_revisions: [],
      });

      const replay = await post(path, body);
      expect(replay.statusCode, replay.body).toBe(200);
      expect(executionSchema.parse(replay.json())).toStrictEqual(result);
      expect(await stored(execution)).toStrictEqual(result);
    });
  });
});
