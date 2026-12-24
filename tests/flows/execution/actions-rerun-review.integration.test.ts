import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { ApiError, InvariantError, ObjectStoreError } from '@malm/contracts';
import { executionSchema } from '@malm/eval-contracts';
import { describe, expect, test, vi } from 'vitest';
import { readControllerSavedWork } from '../../../apps/api/src/evals/executions/controller/actions/saved.ts';
import { enqueueAutomaticTrialAction } from '../../../apps/api/src/evals/executions/controller/capture/receipts.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { scopeControllerSecrets } from '../../../apps/api/src/evals/executions/controller/credential-gates.ts';
import { claimNewParentAction } from '../../../apps/api/src/evals/executions/controller/parent-claims.ts';
import { launchParentAction } from '../../../apps/api/src/evals/executions/controller/parent-jobs.ts';
import type * as Saved from '../../../apps/api/src/evals/executions/controller/saved/main.ts';
import { planSavedReviewer } from '../../../apps/api/src/evals/executions/controller/saved/reviewer-plan.ts';
import { secretCipher } from '../../../apps/api/src/secrets/encryption.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, trial, useActionsSuite } from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

// The grading child needs a sealed release and a root-owned state directory; only the reviewer's
// planning runs here, and the retry and closing code around it is real.
const saved = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/main.ts', async (original) => ({
  ...(await original<typeof Saved>()),
  runControllerSaved: saved.run,
}));

describe.skipIf(!dbUrl)('automatic review after a rerun', () => {
  const suite = useActionsSuite();

  test('queues the review of a rerun after a finished report action, and closes it as failed once its key is disconnected', async () => {
    const execution = id(60),
      cancelledRequest = id(160),
      rerunRequest = id(260);
    // The cancelled run ended in its report, which stays in the execution state.
    await suite.insertExecution({
      execution,
      request: cancelledRequest,
      status: 'completed',
      report: true,
      state: 'finished',
    });
    const { admin } = suite;
    await admin.execute(
      sql`UPDATE malm.executions SET config=jsonb_set(config,'{scenarios,0,expectations}','[{"id":"items","text":"It lists the items."}]'::jsonb) WHERE id=${execution}::uuid`,
    );
    await admin.execute(sql`INSERT INTO malm.execution_requests
      (id,execution_id,org_id,kind,request,resources,request_sha256)
      SELECT ${rerunRequest}::uuid,execution_id,org_id,'rerun',request,resources,${'d'.repeat(64)}
      FROM malm.execution_requests WHERE id=${cancelledRequest}::uuid`);
    await admin.execute(
      sql`UPDATE malm.executions SET current_request_id=${rerunRequest}::uuid WHERE id=${execution}::uuid`,
    );
    const checkpoint = { key: 'captures/rerun.json', sha256: 'e'.repeat(64), bytes: 10 };
    await admin.execute(sql`INSERT INTO malm.attempts
      (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,
       repetition,status,controller_id,retention_state,checkpoint,capture,released_at)
      VALUES (${org}::uuid,${execution}::uuid,${trial.trial_id},2,${rerunRequest}::uuid,
        ${'d'.repeat(64)},0,0,1,'completed',${controller}::uuid,'released',${JSON.stringify(checkpoint)}::jsonb,
        ${JSON.stringify({
          state: 'applied',
          verified: checkpoint,
          manifest: { redaction_checked: true, attempts: [{ judge_state: {} }] },
          release_receipt_pending: false,
        })}::jsonb,now())`);

    await suite.controllerDb.transaction(async (client) => {
      await scopeControllerSecrets(client, org);
      await enqueueAutomaticTrialAction(client, {
        org_id: org,
        execution_id: execution,
        trial_id: trial.trial_id,
        attempt: 2,
        request_id: rerunRequest,
        controller_id: controller,
      });
    });

    const rows = await admin.execute(
      sql`SELECT request_id,trial_id,attempt,kind,state FROM malm.trial_actions WHERE execution_id=${execution}::uuid`,
    );
    expect(rows.rows).toStrictEqual([
      {
        request_id: rerunRequest,
        trial_id: trial.trial_id,
        attempt: 2,
        kind: 'review',
        state: 'queued',
      },
    ]);

    // The provider is disconnected before that review is due.
    const sealed = secretCipher({ active: 'k', keys: { k: '1'.repeat(64) } }).encrypt(
      JSON.stringify({ value: 'deepseek-value', history: [] }),
      { org_id: org, id: id(360), revision: 1 },
    );
    await admin.execute(sql`INSERT INTO malm.secrets
      (id,org_id,name,"use",kind,auth,destinations,encrypted_token,key_id,status)
      VALUES (${id(360)}::uuid,${org}::uuid,'deepseek','model','static','{"type":"static"}','[]',
        ${sealed.encrypted_token},${sealed.key_id},'disabled')`);
    const directory = await mkdtemp(join(tmpdir(), 'malm-review-'));
    const keysFile = join(directory, 'keys.json');
    await writeFile(keysFile, JSON.stringify({ active: 'k', keys: { k: '1'.repeat(64) } }), {
      mode: 0o600,
    });
    const config = {
      ...controllerConfig({ CONTROLLER_ID: controller, CONTROLLER_STATE_DIRECTORY: directory }),
      SECRET_KEYS_FILE: keysFile,
      CONTROLLER_REHEARSAL: '0' as const,
    };
    const store = suite.store;
    const shutdown = new AbortController();
    const errors: unknown[] = [];
    saved.run.mockImplementation(
      async (_host, action: Parameters<typeof launchParentAction>[1]) => {
        const work = await readControllerSavedWork(
          suite.controllerDb,
          action.scope,
          action.automatic_trial_id,
        );
        const [reviewed] = work.trials;
        expect.assert(reviewed);
        await planSavedReviewer({
          run: {
            config,
            pool: suite.controllerDb,
            store,
            action,
            scope: action.scope,
            runtime: config,
            root: directory,
            reviewing: true,
            parallel: false,
            signal: shutdown.signal,
            workSignal: shutdown.signal,
            trialUnit: () => 'unit',
            failedTrials: new Set(),
            sandboxMode: 'local',
            sandboxProvider: null,
            sandboxHeaderProxy: false,
            confirm: () => {
              throw new InvariantError('No grading child starts in this test.');
            },
          },
          trial: reviewed,
          work,
          directory,
          target: directory,
          unit: 'unit',
        });
      },
    );
    const loop = controllerLoop({ config, pool: suite.controllerDb, store }, (error) =>
      errors.push(error),
    );

    const states: unknown[] = [];
    while (states.length < 3) {
      // A later pass of the loop, past the back-off a failed review leaves.
      loop.retryAfter.clear();
      const action = await claimNewParentAction(loop);
      expect.assert(action?.automatic_trial_id);
      launchParentAction(loop, action);
      await Promise.all(loop.parentJobs.values());
      const [review] = (
        await admin.execute(
          sql`SELECT state,automatic_action IS NULL AS unclaimed FROM malm.trial_actions WHERE execution_id=${execution}::uuid`,
        )
      ).rows;
      states.push(review);
    }

    // Two retries, then closed; a closed review is never claimed again.
    expect(states).toStrictEqual([
      { state: 'queued', unclaimed: true },
      { state: 'queued', unclaimed: true },
      { state: 'failed', unclaimed: true },
    ]);
    expect(
      errors.map((error) => (error instanceof ApiError ? [error.code, error.message] : error)),
    ).toStrictEqual(
      Array.from({ length: 3 }, () => [
        'SANDBOX_MODEL_SECRET_MISSING',
        'No active model secret named "deepseek" is available for this evaluation, so no sandbox was started.',
      ]),
    );
    const readable = await suite.controllerDb.transaction(async (client) => {
      await scopeControllerSecrets(client, org);
      return client.execute(sql`SELECT 1 FROM malm.secrets WHERE id=${id(360)}::uuid`);
    });
    expect(readable.rows).toStrictEqual([]);
    await rm(directory, { recursive: true });
  });

  const manualReview = async (execution: string, request: string) => {
    const report = await suite.insertExecution({
      execution,
      request: id(Number(execution.slice(-3)) + 400),
      status: 'completed',
      report: true,
      state: 'finished',
    });
    expect.assert(report);
    const path = `/v1/orgs/${org}/executions/${execution}`;
    const response = await suite.post(`${path}/grade`, {
      request_id: request,
      expected_revision: 1,
      baseline_sha256: report.ref.sha256,
      trials: [{ trial_id: trial.trial_id, attempt: 1 }],
    });
    expect(response.statusCode, response.body).toBe(202);
    const loop = controllerLoop({
      config: controllerConfig({ CONTROLLER_ID: controller }),
      pool: suite.controllerDb,
      store: suite.store,
    });
    /** One pass of the loop, past the back-off a failure leaves: a requeued action is claimed again. */
    const pass = async (failure: Error) => {
      saved.run.mockRejectedValueOnce(failure);
      loop.retryAfter.clear();
      const action = await claimNewParentAction(loop);
      expect(action?.scope.execution_id).toBe(execution);
      expect.assert(action);
      launchParentAction(loop, action);
      await Promise.all(loop.parentJobs.values());
    };
    return { path, report, pass, loop };
  };

  const savedState = async (execution: string) => {
    const [row] = (
      await suite.admin.execute(sql`SELECT t.state AS trial,s.action->>'state' AS action,
        s.action->>'failure' AS failure,s.result_head,s.checkpoint
        FROM malm.trial_actions t JOIN malm.execution_states s
          ON s.org_id=t.org_id AND s.execution_id=t.execution_id
        WHERE t.execution_id=${execution}::uuid`)
    ).rows;
    return row;
  };

  test('closes a manual grade as failed with its real cause after three tries', async () => {
    const execution = id(61);
    const { path, report, pass, loop } = await manualReview(execution, id(161));
    const failure = new ApiError({
      status: 409,
      // Starts with E like a network code, but no retry fixes it.
      code: 'EXECUTION_REPORT_CONFLICT',
      message: 'The report conflicts.',
    });
    await pass(failure);
    await pass(failure);
    expect(await savedState(execution)).toMatchObject({ trial: 'queued', action: null });
    await pass(failure);
    expect(await savedState(execution)).toStrictEqual({
      trial: 'failed',
      action: 'finished',
      failure: 'saved_failed',
      result_head: report.head,
      checkpoint: report.ref,
    });
    const shown = executionSchema.parse((await suite.get(path)).json());
    expect(shown.failure).toMatchObject({
      code: 'EXECUTION_REPORT_CONFLICT',
      message: 'The report conflicts.',
    });
    // The report that follows keeps the cause.
    loop.retryAfter.clear();
    expect((await claimNewParentAction(loop))?.phase).toBe('report');
    expect(executionSchema.parse((await suite.get(path)).json()).failure).toStrictEqual(
      shown.failure,
    );
  });

  test('keeps retrying a manual grade while the database or storage is unavailable', async () => {
    const execution = id(62);
    const { pass } = await manualReview(execution, id(162));
    const failure = new ObjectStoreError('object_store_unavailable');
    for (let attempt = 1; attempt <= 4; attempt++) {
      await pass(failure);
    }
    expect(await savedState(execution)).toMatchObject({ trial: 'queued', action: null });
  });
});
