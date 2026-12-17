import { sql } from 'drizzle-orm';
import { describe, expect, test, vi } from 'vitest';
import { controllerSavedTrialHeadSchema } from '@malm/eval-contracts';
import { controllerSavedKey } from '../../../apps/api/src/evals/results/controller-saved.ts';
import { readControllerReviewSource } from '../../../apps/api/src/evals/executions/judging/controller.ts';
import type * as Results from '../../../apps/api/src/evals/results/controller.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, evaluation, id, org, trial, useActionsSuite } from './actions.fixture.ts';

// The native trial capture is sealed by the controller; this suite seeds only the saved grade.
const native = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../apps/api/src/evals/results/controller.ts', async (original) => {
  const actual = await original<typeof Results>();
  native.read.mockImplementation(actual.readControllerResultRow);
  return { ...actual, readControllerResultRow: native.read };
});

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

    test('reads the saved grade of a trial under its grade id, past a later render', async () => {
      const execution = id(27),
        executeRequest = id(227),
        gradeRequest = id(127),
        gradeId = id(327);
      await insertExecution({
        execution,
        request: executeRequest,
        status: 'completed',
        report: true,
        state: 'finished',
        preparation: true,
      });
      const hash = 'd'.repeat(64);
      const scope = {
        org_id: org,
        evaluation_id: evaluation,
        execution_id: execution,
        request_id: gradeRequest,
        controller_id: controller,
        action_revision: 2,
      };
      const [attempt] = (
        await suite.admin.execute(
          sql`SELECT checkpoint FROM malm.attempts WHERE execution_id=${execution}::uuid`,
        )
      ).rows;
      expect.assert(attempt);
      const nativeRef = controllerSavedTrialHeadSchema.shape.checkpoint.parse(
        attempt['checkpoint'],
      );
      const head = controllerSavedTrialHeadSchema.parse({
        ...scope,
        protocol: 'controller_saved_trial_head_v1',
        grade_id: gradeId,
        trial_id: trial.trial_id,
        attempt: 1,
        source_sha256: nativeRef.sha256,
        checkpoint: {
          key: controllerSavedKey(scope, { trial_id: trial.trial_id, attempt: 1 }, hash),
          sha256: hash,
          bytes: 10,
        },
        grade_sha256: 'e'.repeat(64),
        verdict: 'passed',
      });
      await suite.admin.execute(sql`INSERT INTO malm.trial_actions
        (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint,checkpoint,outcome)
        VALUES (${execution}::uuid,${gradeRequest}::uuid,${trial.trial_id},${org}::uuid,1,'grade','verified',
          ${gradeId}::uuid,${JSON.stringify(nativeRef)}::jsonb,${JSON.stringify(head.checkpoint)}::jsonb,${JSON.stringify(head)}::jsonb)`);
      // A later render of the same attempt must not hide the grade.
      await suite.admin.execute(sql`INSERT INTO malm.trial_actions
        (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint)
        VALUES (${execution}::uuid,${id(128)}::uuid,${trial.trial_id},${org}::uuid,1,'render','verified',
          ${id(328)}::uuid,${JSON.stringify(nativeRef)}::jsonb)`);

      // The saved lookup never reads the native row, so an empty stand-in is enough.
      native.read.mockResolvedValueOnce({});
      const source = await suite.admin.transaction((client) =>
        readControllerReviewSource(
          client,
          { org_id: org, evaluation_id: evaluation, execution_id: execution },
          { trial_id: trial.trial_id, attempt: 1 },
        ),
      );

      expect(source.saved?.grade_id).toBe(gradeId);
    });
  });
});
