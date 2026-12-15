import { tmpdir } from 'node:os';
import { describe, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { withDatabaseSession } from '../../../apps/api/src/database/connection.ts';
import { claimTrialAttempt } from '../../../apps/api/src/evals/executions/controller/ownership.ts';
import { requeueAttempt } from '../../../apps/api/src/evals/executions/controller/requeue.ts';
import { controllerConfig } from '../../../apps/api/src/evals/executions/controller/config.fixture.ts';
import { dbUrl } from '../../support/disposable-postgres.fixture.ts';
import { controller, id, org, trial, useActionsSuite } from './actions.fixture.ts';

describe.skipIf(!dbUrl)('stale job requeue through PostgreSQL', () => {
  const suite = useActionsSuite();
  const { insertExecution } = suite;
  test('a job whose controller holds no database lock is stale, and requeueing resets it from the start', async () => {
    const execution = id(40),
      request = id(140);
    await insertExecution({ execution, request, status: 'queued', queuedAttempt: true });
    const claim = {
      org_id: org,
      execution_id: execution,
      trial_id: trial.trial_id,
      attempt: 1,
      request_id: request,
      controller_id: controller,
    };
    const claimed = await claimTrialAttempt(suite.controllerDb, claim);
    expect.assert(claimed);
    // Taken: other controllers skip it while its controller holds the advisory lock.
    await withDatabaseSession(suite.admin, async (session) => {
      await session.execute(
        sql`SELECT pg_advisory_lock(hashtextextended(${'malm-controller:' + controller},0))`,
      );
      const live = await suite.controllerDb.execute(
        sql`SELECT execution_id FROM malm.pending_controller_stale_attempts(10) WHERE execution_id=${execution}::uuid`,
      );
      expect(live.rows).toStrictEqual([]);
      // A pooled connection would keep the lock, so end the session as a dying controller does.
      throw new Error('session ended');
    }).catch((error: unknown) => {
      expect(error).toMatchObject({ message: 'session ended' });
    });
    // The lock is gone with its session: the mark is stale and frees the job.
    const stale = await suite.controllerDb.execute(
      sql`SELECT execution_id,trial_id,attempt FROM malm.pending_controller_stale_attempts(10) WHERE execution_id=${execution}::uuid`,
    );
    expect(stale.rows).toStrictEqual([
      { execution_id: execution, trial_id: trial.trial_id, attempt: 1 },
    ]);
    await requeueAttempt(
      controllerConfig({ CONTROLLER_STATE_DIRECTORY: tmpdir() }),
      suite.controllerDb,
      claimed,
    );
    const row = await suite.admin.execute(
      sql`SELECT status,controller_id,may_have_started,retention_state
        FROM malm.attempts WHERE execution_id=${execution}::uuid`,
    );
    expect(row.rows).toStrictEqual([
      {
        status: 'queued',
        controller_id: null,
        may_have_started: false,
        retention_state: 'none',
      },
    ]);
    // It is offered again and the next claim takes it for a new controller.
    expect(await claimTrialAttempt(suite.controllerDb, claim)).toStrictEqual(claimed);
  });
});
