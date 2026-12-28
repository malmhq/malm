import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sql } from 'drizzle-orm';
import { describe, expect, test, vi } from 'vitest';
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
});
