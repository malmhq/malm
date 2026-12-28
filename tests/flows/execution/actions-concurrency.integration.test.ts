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
import { requeueOwnAttempts } from '../../../apps/api/src/evals/executions/controller/requeue.ts';
import { controllerAttemptDirectory } from '../../../apps/api/src/evals/executions/controller/runtime.ts';
import { resumePendingRecoveries } from '../../../apps/api/src/evals/executions/controller/trial-finalize.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, trial, useActionsSuite } from './actions.fixture.ts';
import { controllerLoop } from './controller-loop.fixture.ts';

/** A capture that never ends, as against object storage that stopped answering. */
vi.mock('../../../apps/api/src/evals/executions/controller/capture/main.ts', () => ({
  captureControllerAttempt: vi.fn(() => new Promise(() => {})),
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

  test('a restart resumes saving attempts, at most four captures at once', async () => {
    // Earlier tests leave attempts held by this controller.
    await suite.admin.execute(sql`UPDATE malm.attempts SET released_at=clock_timestamp()`);
    const claims = await queued(62, 5);
    const config = controllerConfig({
      CONTROLLER_ID: controller,
      CONTROLLER_STATE_DIRECTORY: await mkdtemp(join(tmpdir(), 'malm-saving-')),
    });
    const running = claims.pop();
    expect.assert(running);
    /** The agent's run ended and the runtime left its outcome: capture is what is left. */
    const save = async (claim: typeof running) => {
      await finishTrial(claim);
      await mkdir(controllerAttemptDirectory(config, claim), { recursive: true });
      await writeFile(join(controllerAttemptDirectory(config, claim), 'outcome.json'), '{}');
    };
    for (const claim of claims) {
      await save(claim);
    }
    expect(await claimTrialAttempt(suite.controllerDb, running)).toStrictEqual(running);
    await suite.admin.execute(sql`UPDATE malm.attempts SET may_have_started=true
      WHERE execution_id=${running.execution_id}::uuid`);
    const stored = () =>
      suite.admin.execute(sql`SELECT status FROM malm.attempts
        WHERE execution_id=${running.execution_id}::uuid ORDER BY repetition`);

    // The restart cut off a transfer of each, which holds a lease for minutes.
    await suite.admin.execute(sql`UPDATE malm.attempts SET capture=jsonb_set(capture,'{active}',
      '{"kind":"file"}') WHERE execution_id=${running.execution_id}::uuid AND status='finalizing'`);

    await requeueOwnAttempts(config, suite.controllerDb);

    const leases = await suite.admin.execute(sql`SELECT count(*)::int AS held FROM malm.attempts
      WHERE execution_id=${running.execution_id}::uuid AND capture->>'active' IS NOT NULL`);
    expect(leases.rows).toStrictEqual([{ held: 0 }]);

    // Only the run the restart cut off starts over; the four finished ones keep their evidence.
    expect((await stored()).rows.map((row) => row['status'])).toStrictEqual([
      ...claims.map(() => 'finalizing'),
      'queued',
    ]);
    await save(running);
    await suite.admin.execute(sql`UPDATE malm.attempts SET may_have_started=true
      WHERE execution_id=${running.execution_id}::uuid`);
    const loop = controllerLoop({ config, pool: suite.controllerDb, store: suite.store });
    for (let pass = 0; pass < 8; pass += 1) {
      await resumePendingRecoveries(loop);
    }
    await vi.waitFor(() => {
      expect(captureControllerAttempt).toHaveBeenCalledTimes(4);
    });
    expect(loop.control.size).toBe(4);
    await rm(config.CONTROLLER_STATE_DIRECTORY, { recursive: true, force: true });
  });
});
