import { sql } from 'drizzle-orm';
import { describe, expect, test, vi } from 'vitest';
import {
  controllerSavedStoredHeadSchema,
  controllerSavedTrialHeadSchema,
  executionSchema,
  reviewWorkRequestSchema,
} from '@malm/eval-contracts';
import { controllerSavedKey } from '../../../apps/api/src/evals/results/controller-saved.ts';
import { readControllerReviewSource } from '../../../apps/api/src/evals/executions/judging/controller.ts';
import type * as Results from '../../../apps/api/src/evals/results/controller.ts';
import { copiesAtOnce } from '../../../apps/api/src/evals/executions/controller/capture/transfers.ts';
import { claimControllerSavedAction } from '../../../apps/api/src/evals/executions/controller/actions/saved.ts';
import { grantControllerSavedTransfer } from '../../../apps/api/src/evals/executions/controller/actions/saved-grade.ts';
import { recordReviewerLogin } from '../../../apps/api/src/evals/executions/controller/saved/reviewer-login.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { planLoginNeedsSignIn, savePlanLogin } from '../../support/plan-login.fixture.ts';
import {
  controller,
  evaluation,
  executeWork,
  id,
  org,
  trial,
  useActionsSuite,
} from './actions.fixture.ts';

// The native trial capture is sealed by the controller; this suite seeds only the saved grade.
const native = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../../apps/api/src/evals/results/controller.ts', async (original) => {
  const actual = await original<typeof Results>();
  native.read.mockImplementation(actual.readControllerResultRow);
  return { ...actual, readControllerResultRow: native.read };
});

const reviewAction = reviewWorkRequestSchema.shape.action.value;

describe.skipIf(!dbUrl)('saved execution actions through HTTP and PostgreSQL', () => {
  const suite = useActionsSuite();
  const { post, insertExecution, stored, expectError } = suite;
  test('keeps reporting each attempt\u2019s review through later saved requests', async () => {
    const execution = id(29),
      executeRequest = id(229),
      reviewRequest = id(129),
      gradeRequest = id(130);
    await insertExecution({
      execution,
      request: executeRequest,
      status: 'completed',
      report: true,
      state: 'finished',
    });
    const reviewRow = (request: string, grade: string, [kind, state]: [string, string]) =>
      suite.admin.execute(sql`INSERT INTO malm.trial_actions
        (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint)
        SELECT execution_id,${request}::uuid,trial_id,org_id,attempt,${kind},${state},${grade}::uuid,checkpoint
        FROM malm.attempts WHERE execution_id=${execution}::uuid`);
    const startRequest = async (
      request: string,
      action: typeof reviewAction | 'grade',
      revision: number,
    ) => {
      const work = {
        ...executeWork(evaluation, request, 'queued'),
        action,
        action_revision: revision,
        baseline: {
          manifest_sha256: 'b'.repeat(64),
          checkpoint: { key: 'baselines/manifest.json', sha256: 'b'.repeat(64), bytes: 10 },
        },
        grading_revisions: [
          {
            trial_id: trial.trial_id,
            attempt: 1,
            grade_id: request,
            created_at: '2026-11-01T00:00:00.000Z',
            ...(action === reviewAction
              ? { source_state: { path: 'state/source.json', sha256: 'b'.repeat(64) } }
              : {}),
          },
        ],
      };
      await suite.admin.execute(sql`INSERT INTO malm.execution_requests
        (id,execution_id,org_id,kind,request,resources,request_sha256)
        SELECT ${request}::uuid,execution_id,org_id,${action === reviewAction ? 'review' : action},
          ${JSON.stringify(work)}::jsonb,resources,request_sha256
        FROM malm.execution_requests WHERE id=${executeRequest}::uuid`);
      await suite.admin.execute(
        sql`UPDATE malm.executions SET current_request_id=${request}::uuid WHERE id=${execution}::uuid`,
      );
    };
    const reviewStage = async () => {
      const response = await suite.get(`/v1/orgs/${org}/executions/${execution}`);
      expect(response.statusCode, response.body).toBe(200);
      return executionSchema.parse(response.json()).stages?.review;
    };

    await reviewRow(executeRequest, id(329), ['review', 'failed']);
    const automatic = { state: 'failed', done: 0, total: 1, failed: 1 };
    expect(await reviewStage()).toStrictEqual(automatic);

    // A review a person started replaces the attempt's earlier review while it runs.
    await startRequest(reviewRequest, reviewAction, 2);
    await reviewRow(reviewRequest, id(330), ['review', 'queued']);
    await suite.admin.execute(
      sql`UPDATE malm.executions SET status='running' WHERE id=${execution}::uuid`,
    );
    expect(await reviewStage()).toStrictEqual({ state: 'running', done: 0, total: 1, failed: 0 });

    // A later saved grade is not a review, so the last review stays.
    await suite.admin.execute(
      sql`UPDATE malm.trial_actions SET state='cancelled' WHERE request_id=${reviewRequest}::uuid`,
    );
    await startRequest(gradeRequest, 'grade', 3);
    await reviewRow(gradeRequest, id(331), ['grade', 'failed']);
    await suite.admin.execute(
      sql`UPDATE malm.executions SET status='completed' WHERE id=${execution}::uuid`,
    );
    expect(await reviewStage()).toStrictEqual({ state: 'cancelled', done: 0, total: 1, failed: 0 });
  });
  test.each([
    [
      'an errored review as failed',
      { flag: { review_errored: true }, number: 31, counts: { done: 0, failed: 1 } },
    ],
    [
      'an ungradable review, or a head saved without the field, as verified',
      { flag: {}, number: 32, counts: { done: 1, failed: 0 } },
    ],
  ])('counts %s', async (_, { flag, number, counts }) => {
    const execution = id(number),
      request = id(number + 200);
    await insertExecution({
      execution,
      request,
      status: 'completed',
      report: true,
      state: 'finished',
    });
    const [attempt] = (
      await suite.admin.execute(
        sql`SELECT checkpoint FROM malm.attempts WHERE execution_id=${execution}::uuid`,
      )
    ).rows;
    expect.assert(attempt);
    const nativeRef = controllerSavedTrialHeadSchema.shape.checkpoint.parse(attempt['checkpoint']);
    const scope = {
      org_id: org,
      evaluation_id: evaluation,
      execution_id: execution,
      request_id: request,
      controller_id: controller,
      action_revision: 1,
    };
    const hash = 'd'.repeat(64);
    // An old head carries no flag at all, so it reads like the ungradable one.
    const head = controllerSavedStoredHeadSchema.parse({
      ...scope,
      protocol: 'controller_saved_trial_head_v1',
      grade_id: id(332),
      trial_id: trial.trial_id,
      attempt: 1,
      source_sha256: nativeRef.sha256,
      checkpoint: {
        key: controllerSavedKey(scope, { trial_id: trial.trial_id, attempt: 1 }, hash),
        sha256: hash,
        bytes: 10,
      },
      grade_sha256: 'e'.repeat(64),
      verdict: 'incomplete',
      ...flag,
    });
    await suite.admin.execute(sql`INSERT INTO malm.trial_actions
      (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint,checkpoint,outcome)
      VALUES (${execution}::uuid,${request}::uuid,${trial.trial_id},${org}::uuid,1,'review','verified',
        ${head.grade_id}::uuid,${JSON.stringify(nativeRef)}::jsonb,${JSON.stringify(head.checkpoint)}::jsonb,${JSON.stringify(head)}::jsonb)`);

    const response = await suite.get(`/v1/orgs/${org}/executions/${execution}`);

    expect(response.statusCode, response.body).toBe(200);
    const status = executionSchema.parse(response.json());
    expect({ review: status.stages?.review, verdict: status.verdict }).toStrictEqual({
      review: { state: counts.failed ? 'failed' : 'completed', total: 1, ...counts },
      verdict: 'incomplete',
    });
  });
  test('a reviewer refused by its plan marks the login', async () => {
    const execution = id(33),
      request = id(233);
    await insertExecution({
      execution,
      request,
      status: 'completed',
      report: true,
      state: 'finished',
    });
    await savePlanLogin(suite.admin, org, 'claude-plan');
    await suite.admin.execute(sql`INSERT INTO malm.trial_actions
      (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint,claimed_at)
      SELECT execution_id,request_id,trial_id,org_id,attempt,'review','requested',${id(333)}::uuid,checkpoint,clock_timestamp()
      FROM malm.attempts WHERE execution_id=${execution}::uuid`);

    await recordReviewerLogin(
      suite.controllerDb,
      { org_id: org, execution_id: execution, request_id: request, trial_id: trial.trial_id },
      {
        agent: { auth: { kind: 'claude-plan' } },
        errors: [{ explanation: 'Cause: Failed to authenticate. API Error: 401' }],
      },
    );

    expect(await planLoginNeedsSignIn(suite.admin, org)).toBe(true);
  });
  describe('saved actions', () => {
    const gradeBody = (baseline: string, request: string) => ({
      request_id: request,
      expected_revision: 1,
      baseline_sha256: baseline,
      trials: [{ trial_id: trial.trial_id, attempt: 1 }],
    });

    test('grants a saved grade one transfer for a whole group of copied files', async () => {
      const execution = id(30),
        request = id(131);
      const report = await insertExecution({
        execution,
        request: id(230),
        status: 'completed',
        report: true,
        state: 'finished',
      });
      expect.assert(report);
      const path = `/v1/orgs/${org}/executions/${execution}/grade`;
      expect((await post(path, gradeBody(report.ref.sha256, request))).statusCode).toBe(202);
      const scope = {
        org_id: org,
        evaluation_id: evaluation,
        execution_id: execution,
        request_id: request,
        controller_id: controller,
        action_revision: 2,
      };
      const pool = suite.controllerDb;
      expect(
        await claimControllerSavedAction(pool, scope, { artifact: 'c'.repeat(64) }),
      ).not.toBeNull();

      await expect(
        grantControllerSavedTransfer(pool, { scope }, { bytes: 20, operations: copiesAtOnce }),
      ).resolves.toBeUndefined();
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
