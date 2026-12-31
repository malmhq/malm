import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sql } from 'drizzle-orm';
import { describe, expect, test, vi } from 'vitest';
import { readControllerSavedWork } from '../../../apps/api/src/evals/executions/controller/actions/saved.ts';
import { runControllerSaved } from '../../../apps/api/src/evals/executions/controller/saved/main.ts';
import { claimNewParentAction } from '../../../apps/api/src/evals/executions/controller/parent-claims.ts';
import { launchParentAction } from '../../../apps/api/src/evals/executions/controller/parent-jobs.ts';
import { runBoundedChild } from '../../../apps/api/src/evals/executions/controller/runtime/child.ts';
import {
  publishSavedGrade,
  requireReviewRoom,
} from '../../../apps/api/src/evals/executions/controller/saved/publish.ts';
import { runSavedTrial } from '../../../apps/api/src/evals/executions/controller/saved/trial.ts';
import { captureControllerAttempt } from '../../../apps/api/src/evals/executions/controller/capture/main.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { claimTrialWithinBudget } from '../../../apps/api/src/evals/executions/controller/execution-budget.ts';
import { holdTrialFinalization } from '../../../apps/api/src/evals/executions/controller/ownership-release.ts';
import { claimTrialAttempt } from '../../../apps/api/src/evals/executions/controller/ownership.ts';
import { recoverControllerAttempt } from '../../../apps/api/src/evals/executions/controller/recovery.ts';
import { controllerAttemptDirectory } from '../../../apps/api/src/evals/executions/controller/runtime.ts';
import { resumePendingRecoveries } from '../../../apps/api/src/evals/executions/controller/trial-finalize.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, trial, useActionsSuite } from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

/** A capture that never ends, as against object storage that stopped answering. */
vi.mock('../../../apps/api/src/evals/executions/controller/capture/main.ts', () => ({
  captureControllerAttempt: vi.fn(() => new Promise(() => {})),
}));
// A review's files and child need a sealed release and a root-owned directory; its claim,
// launch grant and slot are real.
vi.mock('../../../apps/api/src/evals/executions/controller/saved/context.ts', async (original) => ({
  ...(await original<object>()),
  assertPrivateDirectory: vi.fn(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/launch.ts', async (original) => ({
  ...(await original<object>()),
  readSavedInputs: vi.fn(() =>
    Promise.resolve({ staged: [], invocation: {}, observe: () => Promise.resolve(null) }),
  ),
  planSavedLaunch: vi.fn(() => Promise.resolve({ model: null, fingerprint: 'f'.repeat(64) })),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/main.ts', async (original) => ({
  ...(await original<object>()),
  runControllerSaved: vi.fn(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/publish.ts', async (original) => ({
  ...(await original<object>()),
  publishSavedGrade: vi.fn(),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/saved/files.ts', () => ({
  stageControllerSavedFiles: vi.fn(),
}));
vi.mock(
  '../../../apps/api/src/evals/executions/controller/runtime-directory.ts',
  async (original) => ({
    ...(await original<object>()),
    reclaimTreeFromRuntime: vi.fn(),
  }),
);
vi.mock('../../../apps/api/src/evals/executions/controller/runtime/child.ts', () => ({
  runBoundedChild: vi.fn(() => Promise.resolve({ code: 0, stdout: '', stderr: '' })),
}));
vi.mock('../../../apps/api/src/evals/executions/controller/recovery.ts', () => ({
  recoverControllerAttempt: vi.fn(() => Promise.resolve('recovered')),
}));

describe.skipIf(!dbUrl)('trial concurrency through PostgreSQL', () => {
  const suite = useActionsSuite();

  /** An execution of concurrency 1 with `count` queued attempts, and the claim of each. */
  const queued = async (number: number, count: number) => {
    const execution = id(number),
      request = id(number + 100);
    await suite.insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
    const claims = Array.from({ length: count }, (_, index) => ({
      org_id: org,
      execution_id: execution,
      trial_id: trial.trial_id.replace(/1$/u, String(index + 1)),
      attempt: 1,
      request_id: request,
      controller_id: controller,
    }));
    for (const [index, claim] of claims.entries()) {
      if (index > 0) {
        await suite.admin.execute(sql`INSERT INTO malm.attempts
          (org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,
           agent_index,repetition,status)
          SELECT org_id,execution_id,${claim.trial_id},attempt,request_id,request_sha256,
           scenario_index,agent_index,${index + 1},'queued' FROM malm.attempts
          WHERE execution_id=${execution}::uuid AND trial_id=${trial.trial_id}`);
      }
    }
    return claims;
  };

  /** Claim one trial and end its agent's run, leaving its evidence to save. */
  const finishTrial = async (claim: Awaited<ReturnType<typeof queued>>[number]) => {
    expect(await claimTrialWithinBudget(suite.controllerDb, claim)).toStrictEqual(claim);
    await holdTrialFinalization(suite.controllerDb, claim, { uncertain: false });
  };

  test('a finished run frees its slot until four attempts are saving evidence', async () => {
    const claims = await queued(60, 7);
    const [first, second, third, fourth, fifth, sixth, seventh] = claims;
    expect.assert(first && second && third && fourth && fifth && sixth && seventh);
    expect(await claimTrialAttempt(suite.controllerDb, first)).toStrictEqual(first);
    // Concurrency is 1, so nothing else starts while the agent runs.
    expect(await claimTrialWithinBudget(suite.controllerDb, second)).toBeNull();
    await holdTrialFinalization(suite.controllerDb, first, { uncertain: false });
    for (const claim of [second, third, fourth]) {
      await finishTrial(claim);
    }
    // Applied but not yet released is still only saving: it takes no slot back.
    await suite.admin.execute(sql`UPDATE malm.attempts SET status='completed'
      WHERE execution_id=${first.execution_id}::uuid AND trial_id=${first.trial_id}`);
    await finishTrial(fifth);
    // Five are saving, one past the bound, so it holds the only slot.
    expect(await claimTrialWithinBudget(suite.controllerDb, sixth)).toBeNull();
    expect(await claimTrialAttempt(suite.controllerDb, seventh)).toBeNull();
  });

  test('a run of unknown outcome keeps its slot', async () => {
    const [first, second] = await queued(61, 2);
    expect.assert(first && second);
    expect(await claimTrialAttempt(suite.controllerDb, first)).toStrictEqual(first);
    await holdTrialFinalization(suite.controllerDb, first, { uncertain: true });
    expect(await claimTrialWithinBudget(suite.controllerDb, second)).toBeNull();
  });

  test('at most four captures run at once, and other recoveries do not wait for them', async () => {
    // Earlier tests leave attempts held by this controller.
    await suite.admin.execute(sql`UPDATE malm.attempts SET released_at=clock_timestamp()`);
    const config = controllerConfig({
      CONTROLLER_ID: controller,
      CONTROLLER_STATE_DIRECTORY: await mkdtemp(join(tmpdir(), 'malm-saving-')),
    });
    /** The runtime left its outcome, so the controller has this attempt to finish. */
    const leaveOutcome = async (claim: Awaited<ReturnType<typeof queued>>[number]) => {
      await mkdir(controllerAttemptDirectory(config, claim), { recursive: true });
      await writeFile(join(controllerAttemptDirectory(config, claim), 'outcome.json'), '{}');
    };
    const saving = await queued(62, 5);
    for (const claim of saving) {
      await finishTrial(claim);
      await leaveOutcome(claim);
    }
    await suite.admin.execute(sql`UPDATE malm.attempts SET may_have_started=true
      WHERE execution_id=${id(62)}::uuid`);
    const loop = controllerLoop({ config, pool: suite.controllerDb, store: suite.store });
    const passes = async () => {
      for (let pass = 0; pass < 8; pass += 1) {
        await resumePendingRecoveries(loop);
      }
    };
    await passes();
    await vi.waitFor(() => {
      expect(captureControllerAttempt).toHaveBeenCalledTimes(4);
    });
    expect(loop.captures.size).toBe(4);

    // Another run's trial that never started, while all four captures are stuck.
    const [unstarted] = await queued(63, 1);
    expect.assert(unstarted);
    expect(await claimTrialAttempt(suite.controllerDb, unstarted)).toStrictEqual(unstarted);
    await leaveOutcome(unstarted);
    await passes();
    await vi.waitFor(() => {
      expect(recoverControllerAttempt).toHaveBeenCalledWith(loop, unstarted);
    });
    expect(captureControllerAttempt).toHaveBeenCalledTimes(4);
    await rm(config.CONTROLLER_STATE_DIRECTORY, { recursive: true, force: true });
  });

  test('reviews start beside busy trial slots, bounded by concurrency and at most eight', async () => {
    // Only the first attempt is a selected trial, so it is the review that runs below.
    const [first, running, waiting, ...rest] = await queued(64, 11);
    expect.assert(first && running && waiting);
    const finished = [first, ...rest];
    // Concurrency is 1, so this run fills the only trial slot.
    expect(await claimTrialWithinBudget(suite.controllerDb, running)).toStrictEqual(running);
    await suite.admin.execute(
      sql`UPDATE malm.executions SET config=jsonb_set(config,'{scenarios,0,expectations}','[{"id":"items","text":"It lists the items."}]'::jsonb) WHERE id=${running.execution_id}::uuid`,
    );
    const sealed = { key: 'captures/done.json', sha256: 'e'.repeat(64), bytes: 1 };
    const checkpoint = JSON.stringify(sealed);
    for (const claim of finished) {
      await suite.admin.execute(sql`UPDATE malm.attempts SET status='completed',
        controller_id=${controller}::uuid,retention_state='released',released_at=now(),
        checkpoint=${checkpoint}::jsonb
        WHERE execution_id=${claim.execution_id}::uuid AND trial_id=${claim.trial_id}`);
      await suite.admin.execute(sql`INSERT INTO malm.trial_actions
        (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint)
        VALUES (${claim.execution_id}::uuid,${claim.request_id}::uuid,${claim.trial_id},
          ${org}::uuid,1,'review','queued',uuidv7(),${checkpoint}::jsonb)`);
    }
    const root = await mkdtemp(join(tmpdir(), 'malm-publishing-'));
    const config = controllerConfig({
      CONTROLLER_ID: controller,
      CONTROLLER_STATE_DIRECTORY: root,
    });
    const loop = controllerLoop({ config, pool: suite.controllerDb, store: suite.store });
    /** The next review the controller's own pass would start, if it starts one. */
    const claimReview = async () => {
      const claimed = await claimNewParentAction(loop);
      return claimed?.automatic_trial_id ? claimed : null;
    };
    // A trial that has waited for a sandbox goes first, as on a full provider.
    const waited = sql`WHERE execution_id=${running.execution_id}::uuid AND trial_id=${running.trial_id}`;
    await suite.admin.execute(
      sql`UPDATE malm.attempts SET claimed_at=clock_timestamp()-interval '1 minute' ${waited}`,
    );
    expect(await claimReview()).toBeNull();
    await suite.admin.execute(sql`UPDATE malm.attempts SET claimed_at=clock_timestamp() ${waited}`);

    const action = await claimReview();
    expect.assert(action?.automatic_trial_id);
    const reviewedTrial = action.automatic_trial_id;
    // Concurrency is 1, so one review at a time.
    expect(await claimReview()).toBeNull();
    await suite.admin.execute(sql`UPDATE malm.execution_requests SET resources=
      jsonb_set(resources,'{concurrency}','12') WHERE execution_id=${running.execution_id}::uuid`);
    for (let review = 2; review <= 8; review += 1) {
      expect(await claimReview()).not.toBeNull();
    }
    // Nine are ready, and the ninth waits for a review slot.
    expect(await claimReview()).toBeNull();

    // While the reviewer's sandbox may exist, it keeps its review slot.
    vi.mocked(runBoundedChild).mockImplementationOnce(async () => {
      expect(await claimReview()).toBeNull();
      return { code: 0, stdout: '', stderr: '' };
    });
    // Its result is still being published, and the ninth review starts.
    vi.mocked(publishSavedGrade).mockImplementationOnce(async () => {
      expect(await claimReview()).not.toBeNull();
    });
    const work = await readControllerSavedWork(suite.controllerDb, action.scope, reviewedTrial);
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
        sandboxProvider: null,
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
    expect(publishSavedGrade).toHaveBeenCalledTimes(1);
    // Eight reviews running take no trial slot.
    await holdTrialFinalization(suite.controllerDb, running, { uncertain: false });
    expect(await claimTrialWithinBudget(suite.controllerDb, waiting)).toStrictEqual(waiting);
    await rm(root, { recursive: true });
  });

  test('a review the full provider refuses is queued again, not counted, for an hour', async () => {
    const [first] = await queued(65, 1);
    expect.assert(first);
    const checkpoint = JSON.stringify({
      key: 'captures/done.json',
      sha256: 'e'.repeat(64),
      bytes: 1,
    });
    const where = sql`WHERE execution_id=${first.execution_id}::uuid`;
    await suite.admin.execute(sql`UPDATE malm.executions SET config=jsonb_set(config,
      '{scenarios,0,expectations}','[{"id":"items","text":"It lists the items."}]'::jsonb)
      WHERE id=${first.execution_id}::uuid`);
    await suite.admin.execute(sql`UPDATE malm.attempts SET status='completed',
      controller_id=${controller}::uuid,retention_state='released',released_at=now(),
      checkpoint=${checkpoint}::jsonb ${where}`);
    await suite.admin.execute(sql`INSERT INTO malm.trial_actions
      (execution_id,request_id,trial_id,org_id,attempt,kind,state,grade_id,native_checkpoint)
      VALUES (${first.execution_id}::uuid,${first.request_id}::uuid,${first.trial_id},
        ${org}::uuid,1,'review','queued',uuidv7(),${checkpoint}::jsonb)`);
    // Another run holds the provider's only VM, so every reviewer is refused.
    const full = [{ explanation: 'Cause: SANDBOX_PROVIDER_QUOTA_EXCEEDED: All VMs are in use.' }];
    vi.mocked(runControllerSaved).mockImplementation(async () => {
      await Promise.resolve();
      requireReviewRoom(full, new Date().toISOString());
      return false;
    });
    const root = await mkdtemp(join(tmpdir(), 'malm-refused-'));
    const reported = vi.fn();
    const loop = controllerLoop(
      {
        config: controllerConfig({ CONTROLLER_ID: controller, CONTROLLER_STATE_DIRECTORY: root }),
        pool: suite.controllerDb,
        store: suite.store,
      },
      reported,
    );
    for (let pass = 1; pass <= 4; pass += 1) {
      loop.retryAfter.clear();
      const action = await claimNewParentAction(loop);
      expect.assert(action?.automatic_trial_id);
      launchParentAction(loop, action);
      await Promise.all(loop.parentJobs.values());
      const rows = await suite.admin.execute(
        sql`SELECT state,automatic_action IS NULL AS unclaimed FROM malm.trial_actions ${where}`,
      );
      expect(rows.rows).toStrictEqual([{ state: 'queued', unclaimed: true }]);
    }
    expect(runControllerSaved).toHaveBeenCalledTimes(4);
    expect(reported).not.toHaveBeenCalled();
    // After an hour the refusal is saved as the review's error.
    expect(() => {
      requireReviewRoom(full, new Date(Date.now() - 3_700_000).toISOString());
    }).not.toThrow();
    await rm(root, { recursive: true, force: true });
  });
});
