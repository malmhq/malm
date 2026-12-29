import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import {
  controllerExecutionActionSchema,
  controllerSavedIdentity,
  type ControllerScope,
} from '@malm/eval-contracts';
import { analyses } from '../../database/tables/analyses.ts';
import { analysisRowSchema } from '../../analysis/analysis.schema.ts';
import {
  analysisControllerScope,
  analysisReadyCancelledMessage,
} from '../../analysis/controller.ts';
import { controllerLaunchFactSchema } from './config.schema.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import type { Database, Transaction } from '../../../database/connection.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { controllerAttemptDirectory } from './runtime.ts';
import { unsealCaptureTree } from './capture/files.ts';
import { stopSandboxesByLabel } from './sandbox/provider.ts';
import { optionalControllerFact } from './state.ts';
import { pendingControllerRecoveries } from './work.ts';
import { stopProviderReviews } from './reviewers/provider.ts';

/** A start that could not be checked leaves this mark beside the attempt directory, which requeue deletes. */
export const uncheckedStartMark = (root: string) => `${root}.unchecked-start`;

/**
 * Rerun, never resume: stop whatever sandbox carries the attempt's labels, delete its work
 * directory and put the attempt back in the queue from the start. Its controller mark is cleared,
 * so a late write from the old run no longer matches. Terminal and released attempts are left alone,
 * and so is this controller's applied capture, which only waits for its release.
 */
export const requeueAttempt = async (
  config: ExecutionControllerConfig,
  pool: Database,
  scope: Pick<ControllerScope, 'org_id' | 'execution_id' | 'trial_id' | 'attempt'>,
) => {
  // Release still reads this folder, so decide before deleting anything.
  const kept = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, scope.org_id);
    return client.execute(sql`SELECT 1 FROM malm.attempts WHERE org_id=${scope.org_id}::uuid
      AND execution_id=${scope.execution_id}::uuid AND trial_id=${scope.trial_id}
      AND attempt=${scope.attempt} AND (released_at IS NOT NULL
        OR status IN ('completed','failed','cancelled')
        OR (capture->>'state'='applied' AND controller_id=${config.CONTROLLER_ID}::uuid))`);
  });
  if (kept.rows.length) {
    return;
  }
  const root = controllerAttemptDirectory(config, scope);
  const fact = await optionalControllerFact(
    root + '/launch-intent.json',
    controllerLaunchFactSchema,
  );
  const checked = fact ? await stopSandboxesByLabel(config, fact.operation) : true;
  // rm cannot empty the capture's read-only folders.
  await unsealCaptureTree(join(root, 'capture'));
  await rm(root, { recursive: true, force: true });
  if (!checked) {
    await writeFile(uncheckedStartMark(root), '');
  }
  await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, scope.org_id);
    const key = sql`org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid AND trial_id=${scope.trial_id} AND attempt=${scope.attempt}`;
    // Lock the run before its attempt, as every attempt write does.
    await client.execute(
      sql`SELECT id FROM malm.executions WHERE org_id=${scope.org_id}::uuid AND id=${scope.execution_id}::uuid FOR UPDATE`,
    );
    // Return the capture reservation the old run held before its row is reset.
    await client.execute(sql`UPDATE malm.execution_states SET
      reserved_bytes=reserved_bytes-r.bytes,reserved_operations=reserved_operations-r.operations,updated_at=clock_timestamp()
      FROM (SELECT COALESCE((capture->>'reserved_bytes')::bigint,0) AS bytes,
        COALESCE((capture->>'reserved_operations')::bigint,0) AS operations
        FROM malm.attempts WHERE ${key} AND controller_id IS NOT NULL AND released_at IS NULL
          AND status NOT IN ('completed','failed','cancelled') FOR UPDATE) r
      WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid`);
    await client.execute(sql`UPDATE malm.attempts SET status='queued',controller_id=NULL,claimed_at=NULL,
      started_at=NULL,launch_intent=NULL,sandbox=NULL,may_have_started=false,failure=NULL,capture=NULL,facts=NULL,
      checkpoint=NULL,retention_state='none',updated_at=clock_timestamp()
      WHERE ${key} AND controller_id IS NOT NULL AND released_at IS NULL
        AND status NOT IN ('completed','failed','cancelled')`);
    // A cancelled execution never admits the attempt again and its report waits on every
    // unreleased attempt, so the reset attempt ends cancelled like an unclaimed one at cancel.
    await client.execute(sql`UPDATE malm.attempts SET status='cancelled',released_at=clock_timestamp(),
      updated_at=clock_timestamp() WHERE ${key} AND status='queued' AND controller_id IS NULL
      AND released_at IS NULL AND EXISTS(SELECT 1 FROM malm.executions e
        WHERE e.org_id=${scope.org_id}::uuid AND e.id=${scope.execution_id}::uuid
        AND e.cancel_requested_at IS NOT NULL)`);
    // Saving the last trial's evidence left the run `finalizing`, which is offered no work.
    await client.execute(sql`UPDATE malm.executions SET status='queued',updated_at=clock_timestamp()
      WHERE org_id=${scope.org_id}::uuid AND id=${scope.execution_id}::uuid AND status='finalizing'
        AND EXISTS(SELECT 1 FROM malm.attempts WHERE ${key} AND status='queued' AND released_at IS NULL)`);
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

type JobRef = { org_id: string; execution_id: string; trial_id: string | null };
type Action = z.infer<typeof controllerExecutionActionSchema>;
type AnalysisRow = z.infer<typeof analysisRowSchema>;

/** Where a parent action keeps its private work files. */
const actionDirectory = (config: ExecutionControllerConfig, action: Action) => {
  const base = config.CONTROLLER_STATE_DIRECTORY;
  const hash = canonicalJson(toJsonValue(action.scope)).hash.slice(0, 32);
  if (action.phase === 'preparation') {
    return join(base, 'preparations', hash);
  }
  return action.phase === 'report'
    ? join(base, 'reports', hash)
    : join(base, 'saved', controllerSavedIdentity(action).id);
};

/** The action this job holds, read under the organization's scope. */
const readHeldAction = (pool: Database, job: JobRef) =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, job.org_id);
    const held = job.trial_id
      ? await client.execute(sql`SELECT automatic_action AS action FROM malm.trial_actions
          WHERE org_id=${job.org_id}::uuid AND execution_id=${job.execution_id}::uuid
            AND trial_id=${job.trial_id} AND automatic_action IS NOT NULL`)
      : await client.execute(sql`SELECT action FROM malm.execution_states
          WHERE org_id=${job.org_id}::uuid AND execution_id=${job.execution_id}::uuid AND action IS NOT NULL`);
    return controllerExecutionActionSchema.nullable().parse(held.rows[0]?.['action'] ?? null);
  });

/** Put the held work back in the queue: finished trial results stay, unfinished ones start over. */
const resetHeldAction = async (
  client: Transaction,
  { job, action, adopter }: { job: JobRef; action: Action; adopter: string },
) => {
  const { scope } = action;
  await client.execute(
    sql`SELECT id FROM malm.executions WHERE org_id=${scope.org_id}::uuid AND id=${scope.execution_id}::uuid FOR UPDATE`,
  );
  // Another controller may have reset and reclaimed this action since it was read.
  const unchanged = job.trial_id
    ? await client.execute(sql`SELECT 1 FROM malm.trial_actions WHERE org_id=${scope.org_id}::uuid
        AND execution_id=${scope.execution_id}::uuid AND request_id=${scope.request_id}::uuid
        AND trial_id=${job.trial_id} AND automatic_action=${toJsonValue(action)}::jsonb`)
    : await client.execute(sql`SELECT 1 FROM malm.execution_states WHERE org_id=${scope.org_id}::uuid
        AND execution_id=${scope.execution_id}::uuid AND action=${toJsonValue(action)}::jsonb`);
  if (!unchanged.rows.length) {
    return false;
  }
  const rows = sql`org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid AND request_id=${scope.request_id}::uuid AND (${job.trial_id}::text IS NULL OR trial_id=${job.trial_id})`;
  await client.execute(sql`UPDATE malm.trial_actions SET state='queued',request_sha256=NULL,
    checkpoint=NULL,outcome=NULL,claimed_at=NULL WHERE ${rows} AND state NOT IN ('verified','failed','cancelled')`);
  if (job.trial_id) {
    await client.execute(sql`UPDATE malm.trial_actions SET automatic_action=NULL WHERE ${rows}`);
    return true;
  }
  const mine = sql`org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid`;
  // A report goes back to the finished trials it was claimed from, under the controller that
  // reclaims it; a preparation or saved action goes back to unclaimed.
  const next =
    action.phase === 'report'
      ? toJsonValue({
          protocol: action.protocol,
          scope: { ...scope, controller_id: adopter },
          phase: 'trials',
          state: 'finished',
          artifact_sha256: action.artifact_sha256,
          resources: action.resources,
        })
      : null;
  await client.execute(
    sql`UPDATE malm.execution_states SET action=${next}::jsonb,updated_at=clock_timestamp() WHERE ${mine}`,
  );
  if (action.phase !== 'report') {
    await client.execute(sql`UPDATE malm.executions SET
      status=CASE WHEN cancel_requested_at IS NOT NULL THEN 'stopping' ELSE 'queued' END,
      updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND id=${scope.execution_id}::uuid`);
  }
  return true;
};

/**
 * Rerun, never resume, for a parent action or automatic review: stop its provider-review
 * sandboxes by label, delete its work directory and reset it in place.
 */
export const requeueAction = async (
  config: ExecutionControllerConfig,
  pool: Database,
  job: JobRef & { ownedBy?: string },
) => {
  const { ownedBy } = job;
  const action = await readHeldAction(pool, job);
  // A finished action and a report that settled on lost evidence are final; nothing reclaims them.
  if (
    !action ||
    action.state === 'finished' ||
    (action.phase === 'report' && action.state === 'unknown')
  ) {
    return false;
  }
  // A failed job resets only what it still holds, never a job another controller reclaimed.
  if (ownedBy && action.scope.controller_id !== ownedBy) {
    return false;
  }
  const directory = actionDirectory(config, action);
  await stopProviderReviews(config, directory);
  await rm(directory, { recursive: true, force: true });
  return pool.transaction(async (client) => {
    await scopeControllerSecrets(client, job.org_id);
    return resetHeldAction(client, { job, action, adopter: config.CONTROLLER_ID });
  });
};

/** Where an analysis keeps its private work files. */
const analysisDirectory = (config: ExecutionControllerConfig, row: AnalysisRow) =>
  join(
    config.CONTROLLER_STATE_DIRECTORY,
    'analyses',
    canonicalJson(toJsonValue(analysisControllerScope(row, row.controller_id ?? ''))).hash.slice(
      0,
      32,
    ),
  );

const settledAnalysis = (row: AnalysisRow) => {
  if (row.output) {
    return sql`released_at=clock_timestamp()`;
  }
  if (row.cancel_requested_at) {
    return sql`status='cancelled',message=${analysisReadyCancelledMessage},finished_at=clock_timestamp(),released_at=clock_timestamp()`;
  }
  return sql`status='queued',controller_id=NULL,artifact_sha256=NULL,claimed_at=NULL,launch_granted_at=NULL,
    anchor=NULL,input_sha256=NULL,message=NULL,bytes=0,operations=0`;
};

/**
 * Rerun, never resume, for an analysis: delete its work directory and queue it again. A
 * published output stays; a cancelled one ends cancelled.
 */
export const requeueAnalysis = async (
  config: ExecutionControllerConfig,
  pool: Database,
  { org_id, analysis_id }: { org_id: string; analysis_id: string },
) => {
  const row = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, org_id);
    const found = await client
      .select()
      .from(analyses)
      .where(and(eq(analyses.org_id, org_id), eq(analyses.id, analysis_id)));
    return found[0] ? analysisRowSchema.parse(found[0]) : null;
  });
  if (!row?.controller_id || row.released_at) {
    return false;
  }
  const directory = analysisDirectory(config, row);
  await stopProviderReviews(config, directory);
  await rm(directory, { recursive: true, force: true });
  const settled = settledAnalysis(row);
  const reset = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, org_id);
    return client.execute(sql`UPDATE malm.analyses SET ${settled},reserved_bytes=0,reserved_operations=0,
      updated_at=clock_timestamp() WHERE org_id=${org_id}::uuid AND id=${analysis_id}::uuid
      AND controller_id=${row.controller_id}::uuid AND released_at IS NULL RETURNING id`);
  });
  return reset.rows.length > 0;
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
