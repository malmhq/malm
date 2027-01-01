import { sql } from 'drizzle-orm';
import type { ControllerScope } from '@malm/eval-contracts';
import type { Database } from '../../../database/connection.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { requeueAnalysis } from './requeue-analysis.ts';
import { requeueAction, requeueAttempt } from './requeue.ts';
import { pendingControllerRecoveries } from './work.ts';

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

/** The controllers' stale jobs, one page; `own` also takes this controller's own earlier run. */
const requeuePage = async (config: ExecutionControllerConfig, pool: Database, own: boolean) => {
  const owner = own ? config.CONTROLLER_ID : null;
  const actions = await pool.execute(
    sql`SELECT * FROM malm.pending_controller_stale_actions(${owner}::uuid, 100)`,
  );
  const analysisRows = await pool.execute(
    sql`SELECT * FROM malm.pending_controller_stale_analyses(${owner}::uuid, 100)`,
  );
  let changed = false;
  for (const row of actions.rows) {
    const trial = row['trial_id'];
    changed =
      (await requeueAction(config, pool, {
        org_id: String(row['org_id']),
        execution_id: String(row['execution_id']),
        trial_id: typeof trial === 'string' ? trial : null,
      })) || changed;
  }
  for (const row of analysisRows.rows) {
    changed =
      (await requeueAnalysis(config, pool, {
        org_id: String(row['org_id']),
        analysis_id: String(row['analysis_id']),
      })) || changed;
  }
  return { more: actions.rows.length + analysisRows.rows.length > 0, changed };
};

/** On restart this controller owns no running job: requeue every action, review and analysis it still holds. */
export const requeueOwnJobs = async (config: ExecutionControllerConfig, pool: Database) => {
  for (;;) {
    const page = await requeuePage(config, pool, true);
    if (!page.more || !page.changed) {
      return;
    }
  }
};

/** Another controller's jobs are free to take once that controller's database lock is gone. */
export const requeueStaleJobs = async (config: ExecutionControllerConfig, pool: Database) => {
  await requeuePage(config, pool, false);
};
