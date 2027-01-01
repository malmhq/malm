import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { sha256 } from '@malm/contracts';
import { hostedEvalConfigSchema } from '@malm/eval-contracts';
import type * as Contracts from '@malm/eval-contracts';
import { describe, expect, test, vi } from 'vitest';
import { readControllerSavedWork } from '../../../apps/api/src/evals/executions/controller/actions/saved.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { claimNewParentAction } from '../../../apps/api/src/evals/executions/controller/parent-claims.ts';
import { launchParentAction } from '../../../apps/api/src/evals/executions/controller/parent-jobs.ts';
import {
  stageControllerSavedFiles,
  uploadControllerSavedFiles,
} from '../../../apps/api/src/evals/executions/controller/saved/files.ts';
import { runSavedTrial } from '../../../apps/api/src/evals/executions/controller/saved/trial.ts';
import { runControllerSaved } from '../../../apps/api/src/evals/executions/controller/saved/main.ts';
import { runBoundedChild } from '../../../apps/api/src/evals/executions/controller/runtime/child.ts';
import { startProviderReview } from '../../../apps/api/src/evals/executions/controller/reviewers/provider.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import {
  config as evalConfig,
  controller,
  id,
  manifest,
  org,
  other,
  trial,
  useActionsSuite,
} from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

// The publish step is real. Only what needs root, Linux or object storage around it is replaced:
// taking the child's tree back, opening its files and uploading them.
vi.mock('node:fs/promises', async (original) => ({
  ...(await original<object>()),
  chown: vi.fn(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/capture/files.ts', async (original) => ({
  ...(await original<object>()),
  openCaptureFile: (directory: string, path: string) => open(join(directory, path), 'r'),
}));
vi.mock(
  '../../../apps/api/src/evals/executions/controller/runtime-directory.ts',
  async (original) => ({
    ...(await original<object>()),
    reclaimTreeFromRuntime: vi.fn(),
  }),
);
vi.mock('../../../apps/api/src/evals/executions/controller/saved/files.ts', async (original) => ({
  ...(await original<object>()),
  stageControllerSavedFiles: vi.fn(),
  uploadControllerSavedFiles: vi.fn(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/context.ts', async (original) => ({
  ...(await original<object>()),
  assertPrivateDirectory: vi.fn(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/launch.ts', async (original) => ({
  ...(await original<object>()),
  readSavedInputs: vi.fn(() =>
    Promise.resolve({
      source: {},
      staged: [],
      invocation: {},
      observe: () => Promise.resolve(null),
    }),
  ),
  planSavedLaunch: vi.fn(() =>
    Promise.resolve({
      agent: {},
      model: { base_url: '', nonce: '' },
      fingerprint: 'f'.repeat(64),
    }),
  ),
}));
vi.mock(
  '../../../apps/api/src/evals/executions/controller/reviewers/provider.ts',
  async (original) => ({
    ...(await original<object>()),
    startProviderReview: vi.fn(() => Promise.resolve({ sandbox: {}, cleanup: vi.fn() })),
  }),
);
vi.mock(
  '../../../apps/api/src/evals/executions/controller/runtime/provider-runtime.ts',
  async (original) => ({
    ...(await original<object>()),
    deliveredModelKey: vi.fn(() => Promise.resolve('')),
  }),
);
vi.mock('../../../apps/api/src/evals/executions/controller/runtime/child.ts', () => ({
  runBoundedChild: vi.fn(() => Promise.resolve({ code: 0, stdout: '', stderr: '' })),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/main.ts', async (original) => ({
  ...(await original<object>()),
  runControllerSaved: vi.fn(),
}));
// The child's invocation, checkpoint and grade are stand-ins holding only what is read here.
vi.mock('@malm/eval-contracts', async (original) => ({
  ...(await original<typeof Contracts>()),
  controllerSavedReviewInvocationSchema: { parse: (value: unknown) => value },
  controllerSavedTrialCheckpointSchema: { parse: (value: unknown) => value },
  evalAgentDelivery: () => ({}),
  gradeSchema: { parse: (value: unknown) => value },
}));

describe.skipIf(!dbUrl)('automatic reviews the provider or a trial holds back', () => {
  const suite = useActionsSuite();

  /** A queued review of one released attempt for each trial. */
  const reviewable = async (
    execution: string,
    { orgId = org, trials = 1, queuedAt = new Date() },
  ) => {
    const checkpoint = JSON.stringify({
      key: 'captures/done.json',
      sha256: 'e'.repeat(64),
      bytes: 1,
    });
    const where = sql`WHERE execution_id=${execution}::uuid`;
    await suite.admin.execute(sql`UPDATE malm.executions SET config=jsonb_set(config,
      '{scenarios,0,expectations}','[{"id":"items","text":"It lists the items."}]'::jsonb) WHERE id=${execution}::uuid`);
    for (let index = 2; index <= trials; index += 1) {
      await suite.admin.execute(sql`INSERT INTO malm.attempts
        (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,
         agent_index,repetition,status)
        SELECT org_id,execution_id,${`${trial.trial_id}-${String(index)}`},attempt,request_id,
         request_sha256,scenario_index,agent_index,${index},'queued' FROM malm.attempts
        ${where} AND trial_id=${trial.trial_id}`);
    }
    await suite.admin.execute(sql`UPDATE malm.attempts SET status='completed',
      controller_id=${controller}::uuid,retention_state='released',released_at=now(),
      checkpoint=${checkpoint}::jsonb ${where}`);
    await suite.admin.execute(sql`INSERT INTO malm.trial_actions
      (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint,created_at)
      SELECT execution_id,request_id,trial_id,${orgId}::uuid,1,'review','queued',uuidv7(),
        ${checkpoint}::jsonb,${queuedAt.toISOString()} FROM malm.attempts ${where}`);
  };

  /** One of the first organization's trials has waited a minute for a sandbox: its reviews hold. */
  const waitForSandbox = async (execution: string, request: string) => {
    await suite.insertExecution({ execution, request, status: 'running', queuedAttempt: true });
    await suite.admin.execute(sql`UPDATE malm.attempts SET status='preparing',
      controller_id=${controller}::uuid,retention_state='reserved',
      claimed_at=clock_timestamp()-interval '1 minute' WHERE execution_id=${execution}::uuid`);
  };

  /** An execution of the other organization, which sorts after the first one's. */
  const queuedInOtherOrganization = async (execution: string, request: string) => {
    const evaluation = id(5);
    await suite.admin.execute(sql`INSERT INTO malm.evaluations
      (id,org_id,config,inputs,created_by_kind,created_by_id)
      VALUES (${evaluation}::uuid,${other}::uuid,
        ${JSON.stringify(hostedEvalConfigSchema.parse({ ...evalConfig, evaluation_id: evaluation }))}::jsonb,
        ${JSON.stringify(manifest)}::jsonb,'api-key','key_other') ON CONFLICT DO NOTHING`);
    await suite.insertExecution({
      execution,
      request,
      status: 'queued',
      queuedAttempt: true,
      orgId: other,
      evaluationId: evaluation,
    });
  };

  const newLoop = (report?: (error: unknown) => void) =>
    controllerLoop(
      {
        config: controllerConfig({ CONTROLLER_ID: controller }),
        pool: suite.controllerDb,
        store: suite.store,
      },
      report,
    );

  test('a review queued long ago is requeued for an hour, then waits for a sandbox', async () => {
    const execution = id(70);
    await suite.insertExecution({
      execution,
      request: id(170),
      status: 'queued',
      queuedAttempt: true,
    });
    await reviewable(execution, { queuedAt: new Date(Date.now() - 7_200_000) });
    const root = await mkdtemp(join(tmpdir(), 'malm-refused-'));
    let gradeId = '';
    // What the grading child leaves when the provider refused its reviewer a sandbox.
    vi.mocked(stageControllerSavedFiles).mockImplementation(async (run, { directory, trial }) => {
      const work = await readControllerSavedWork(suite.controllerDb, run.scope, trial);
      const [reviewed] = work.trials;
      expect.assert(reviewed);
      gradeId = reviewed.grade_id;
      const path = `grades/${trial}/${gradeId}.json`;
      const grade = JSON.stringify({
        reviews: [
          { grade: 'error', explanation: 'Cause: SANDBOX_PROVIDER_QUOTA_EXCEEDED: No VM left.' },
        ],
      });
      await mkdir(join(directory, `grades/${trial}`), { recursive: true });
      await writeFile(join(directory, path), grade);
      await writeFile(
        join(directory, 'saved-grading.json'),
        JSON.stringify({
          ...run.scope,
          action: 'judge',
          source: {},
          source_checkpoint: reviewed.native_checkpoint,
          attempt: { grade: path },
          files: [{ path, sha256: sha256(Buffer.from(grade)), bytes: grade.length }],
        }),
      );
    });
    const config = controllerConfig({
      CONTROLLER_ID: controller,
      CONTROLLER_STATE_DIRECTORY: root,
    });
    vi.mocked(runControllerSaved).mockImplementation(async (_host, action) => {
      const work = await readControllerSavedWork(
        suite.controllerDb,
        action.scope,
        action.automatic_trial_id,
      );
      const [reviewed] = work.trials;
      expect.assert(reviewed);
      const { signal } = new AbortController();
      await runSavedTrial(
        {
          config,
          pool: suite.controllerDb,
          store: suite.store,
          action,
          scope: action.scope,
          runtime: config,
          root,
          reviewing: true,
          parallel: false,
          signal,
          workSignal: signal,
          trialUnit: () => 'unit',
          failedTrials: new Set(),
          sandboxMode: 'local',
          sandboxProvider: 'e2b',
          sandboxHeaderProxy: false,
          confirm: (unit) => ({
            kind: 'local',
            protocol: 'controller_local_child_v1',
            unit,
            children_absent: true,
            observed_at: new Date().toISOString(),
          }),
        },
        reviewed,
      );
      return false;
    });
    const reported = vi.fn();
    const loop = controllerLoop({ config, pool: suite.controllerDb, store: suite.store }, reported);
    for (let pass = 1; pass <= 4; pass += 1) {
      loop.retryAfter.clear();
      const action = await claimNewParentAction(loop);
      expect.assert(action?.automatic_trial_id);
      launchParentAction(loop, action);
      await Promise.all(loop.parentJobs.values());
      const rows = await suite.admin.execute(
        sql`SELECT state,automatic_action IS NULL AS unclaimed FROM malm.trial_actions
          WHERE execution_id=${execution}::uuid`,
      );
      expect(rows.rows).toStrictEqual([{ state: 'queued', unclaimed: true }]);
    }
    expect(reported).not.toHaveBeenCalled();
    expect(uploadControllerSavedFiles).not.toHaveBeenCalled();
    const failWhenFull = () =>
      vi.mocked(startProviderReview).mock.calls.map(([options]) => options.failWhenFull);
    expect(failWhenFull()).toStrictEqual([true, true, true, true]);
    const tryAgain = async () => {
      loop.retryAfter.clear();
      const action = await claimNewParentAction(loop);
      expect.assert(action);
      launchParentAction(loop, action);
      await Promise.all(loop.parentJobs.values());
    };
    // A try that starts inside the hour and ends after it is still queued again.
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start + 3_500_000);
    vi.mocked(runBoundedChild).mockImplementationOnce(() => {
      clock.mockReturnValue(start + 3_700_000);
      return Promise.resolve({ code: 0, stdout: '', stderr: '' });
    });
    await tryAgain();
    expect(uploadControllerSavedFiles).not.toHaveBeenCalled();
    // The next one, however long the review was held, waits for a sandbox; a refusal then is
    // published.
    await tryAgain();
    clock.mockRestore();
    expect(failWhenFull()).toStrictEqual([true, true, true, true, true, false]);
    const uploaded = vi
      .mocked(uploadControllerSavedFiles)
      .mock.calls.map(([, { files }]) => files.map(({ path }) => path));
    expect(uploaded).toStrictEqual([[`grades/${trial.trial_id}/${gradeId}.json`]]);
    await suite.admin.execute(
      sql`DELETE FROM malm.trial_actions WHERE execution_id=${execution}::uuid`,
    );
    await rm(root, { recursive: true, force: true });
  });

  test('held reviews of one organization do not hide the reviews of another', async () => {
    const held = id(71),
      free = id(72);
    await suite.insertExecution({
      execution: held,
      request: id(171),
      status: 'queued',
      queuedAttempt: true,
    });
    // More reviews than one pass lists, all older than the other organization's.
    await reviewable(held, { trials: 40, queuedAt: new Date(Date.now() - 60_000) });
    await waitForSandbox(id(73), id(173));
    await queuedInOtherOrganization(free, id(172));
    await reviewable(free, { orgId: other });
    const loop = controllerLoop({
      config: controllerConfig({ CONTROLLER_ID: controller }),
      pool: suite.controllerDb,
      store: suite.store,
    });
    expect((await claimNewParentAction(loop))?.scope.execution_id).toBe(free);
  });

  test('a full page of held executions does not hide the next one', async () => {
    await suite.admin.execute(sql`DELETE FROM malm.trial_actions`);
    // As many held executions as one pass lists, in the organization that sorts first.
    for (let index = 0; index < 32; index += 1) {
      const execution = id(200 + index);
      await suite.insertExecution({
        execution,
        request: id(300 + index),
        status: 'queued',
        queuedAttempt: true,
      });
      await reviewable(execution, {});
    }
    await waitForSandbox(id(74), id(174));
    await queuedInOtherOrganization(id(75), id(175));
    await reviewable(id(75), { orgId: other });
    const loop = newLoop();
    expect((await claimNewParentAction(loop))?.automatic_trial_id).toBeUndefined();
    expect((await claimNewParentAction(loop))?.scope.execution_id).toBe(id(75));
    expect(loop.reviewsPassedOver).toStrictEqual([]);
  });

  test('a review that always fails to claim does not block its execution', async () => {
    await suite.admin.execute(sql`DELETE FROM malm.trial_actions`);
    const execution = id(76);
    await queuedInOtherOrganization(execution, id(176));
    await reviewable(execution, { orgId: other, trials: 2 });
    await suite.admin.execute(sql`CREATE FUNCTION malm.refuse_claim() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'broken review'; END $$`);
    await suite.admin.execute(
      sql.raw(`CREATE TRIGGER refuse_claim BEFORE UPDATE ON malm.trial_actions FOR EACH ROW
        WHEN (OLD.trial_id = '${trial.trial_id}') EXECUTE FUNCTION malm.refuse_claim()`),
    );
    const reported = vi.fn();
    const loop = newLoop(reported);
    await claimNewParentAction(loop);
    expect(reported).toHaveBeenCalledTimes(1);
    expect((await claimNewParentAction(loop))?.automatic_trial_id).toBe(`${trial.trial_id}-2`);
    await suite.admin.execute(sql`DROP FUNCTION malm.refuse_claim CASCADE`);
  });
});
