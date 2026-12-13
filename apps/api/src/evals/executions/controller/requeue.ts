import { rm } from 'node:fs/promises';
import { sql } from 'drizzle-orm';
import type { ControllerScope } from '@malm/eval-contracts';
import { controllerLaunchFactSchema } from './config.schema.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import type { Database } from '../../../database/connection.ts';
import { scopeControllerConnections } from './credential-gates.ts';
import { controllerAttemptDirectory } from './runtime.ts';
import { stopSandboxesByLabel } from './sandbox/provider.ts';
import { optionalControllerFact } from './state.ts';
import { pendingControllerRecoveries } from './work.ts';

/**
 * Rerun, never resume: stop whatever sandbox carries the attempt's labels, delete its work
 * directory and put the attempt back in the queue from the start. Its controller mark is cleared,
 * so a late write from the old run no longer matches. Terminal and released attempts are left alone.
 */
export const requeueAttempt = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scope: Pick<ControllerScope, 'org_id' | 'execution_id' | 'trial_id' | 'attempt'>,
) => {
  const root = controllerAttemptDirectory(config, scope);
  const fact = await optionalControllerFact(
    root + '/launch-intent.json',
    controllerLaunchFactSchema,
  );
  if (fact) {
    await stopSandboxesByLabel(config, fact.operation);
  }
  await rm(root, { recursive: true, force: true });
  await pool.transaction(async (client) => {
    await scopeControllerConnections(client, scope.org_id);
    const key = sql`org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid AND trial_id=${scope.trial_id} AND attempt=${scope.attempt}`;
    // Return the capture reservation the old run held before its row is reset.
    await client.execute(sql`UPDATE malm.execution_states SET
      reserved_bytes=reserved_bytes-r.bytes,reserved_operations=reserved_operations-r.operations,updated_at=clock_timestamp()
      FROM (SELECT COALESCE((capture->>'reserved_bytes')::bigint,0) AS bytes,
        COALESCE((capture->>'reserved_operations')::bigint,0) AS operations
        FROM malm.attempts WHERE ${key} AND controller_id IS NOT NULL AND released_at IS NULL
          AND status NOT IN ('completed','failed','cancelled') FOR UPDATE) r
      WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid`);
    await client.execute(sql`UPDATE malm.attempts SET status='queued',controller_id=NULL,claimed_at=NULL,
      started_at=NULL,launch_intent=NULL,sandbox=NULL,may_have_started=false,failure=NULL,capture=NULL,
      checkpoint=NULL,retention_state='none',updated_at=clock_timestamp()
      WHERE ${key} AND controller_id IS NOT NULL AND released_at IS NULL
        AND status NOT IN ('completed','failed','cancelled')`);
  });
};

const requeueAll = async (
  config: ExecutionControllerConfig,
  pool: Database,
  rows: Record<string, unknown>[],
) => {
  for (const row of rows) {
    await requeueAttempt(config, pool, {
      org_id: String(row['org_id']),
      execution_id: String(row['execution_id']),
      trial_id: String(row['trial_id']),
      attempt: Number(row['attempt']),
    });
  }
};

/** On restart this controller owns no running job: requeue every attempt it still holds. */
export const requeueOwnAttempts = async (config: ExecutionControllerConfig, pool: Database) => {
  let after: Pick<ControllerScope, 'execution_id' | 'trial_id' | 'attempt'> | undefined;
  for (;;) {
    const page = await pendingControllerRecoveries(pool, config.CONTROLLER_ID, after);
    await requeueAll(config, pool, page);
    after = page.at(-1);
    if (page.length < 32 || !after) {
      return;
    }
  }
};

/** Another controller's job is free to take once that controller's database lock is gone. */
export const requeueStaleAttempts = async (config: ExecutionControllerConfig, pool: Database) => {
  const stale = await pool.execute(sql`SELECT * FROM malm.pending_controller_stale_attempts(100)`);
  await requeueAll(config, pool, stale.rows);
};
