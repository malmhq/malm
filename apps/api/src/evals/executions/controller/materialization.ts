import { sql } from 'drizzle-orm';
import type { Database } from '../../../database/connection.ts';
import { controllerFailureCauseSchema, trialSelectionBatch } from '@malm/eval-contracts';
import { materializationScopeSchema, materializationRowSchema } from './materialization.schema.ts';
import { controllerGateRowSchema } from './ownership.schema.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { InvariantError } from '@malm/contracts';
import { endExecutionWithoutSandbox } from './release-replaced.ts';
import { controllerLogger } from '../../../observability/logger.ts';
import type { ControllerLoop } from './loop-state.ts';

/** Incomplete selections are expanded independently of trial admission in bounded transactions. */
export const pendingControllerMaterializations = async (pool: Database) => {
  const candidates = await pool.execute(
    sql`SELECT * FROM malm.pending_controller_materializations(4)`,
  );
  const pending = await Promise.all(
    candidates.rows.map(async (candidate) => {
      const orgId = String(candidate['org_id']);
      const executionId = String(candidate['execution_id']);
      return pool.transaction(async (client) => {
        await scopeControllerSecrets(client, orgId);
        const result =
          await client.execute(sql`SELECT org_id,id AS execution_id FROM malm.executions
          WHERE org_id=${orgId}::uuid AND id=${executionId}::uuid AND NOT is_materialized
            AND cancel_requested_at IS NULL AND status IN ('queued','preparing')
            AND EXISTS (SELECT 1 FROM malm.organizations WHERE id=${orgId}::uuid AND status='active')`);
        return result.rows[0];
      });
    }),
  );
  return materializationScopeSchema.array().parse(pending.filter(Boolean));
};

/** Cursor and rows commit together, so a lost reply resumes after the committed batch. */
export const materializeControllerExecution = (
  pool: Database,
  orgId: string,
  executionId: string,
) =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, orgId);
    const organization = await client.execute(
      sql`SELECT status='active' AS live FROM malm.organizations WHERE id=${orgId}::uuid FOR SHARE`,
    );
    if (!organization.rows.length || !controllerGateRowSchema.parse(organization.rows[0]).live) {
      return null;
    }
    const result = await client.execute(
      sql`SELECT e.config AS config,e.selection->'manifest' AS selection_manifest,e.materialized_count,e.is_materialized AS materialization_complete,r.request AS work_request FROM malm.executions e JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id WHERE e.org_id=${orgId}::uuid AND e.id=${executionId}::uuid AND jsonb_typeof(e.selection->'manifest')='object' AND e.cancel_requested_at IS NULL AND e.status IN ('queued','preparing') FOR UPDATE OF e`,
    );
    if (!result.rows.length) {
      return null;
    }
    const row = materializationRowSchema.parse(result.rows[0]);
    if (row.materialization_complete) {
      return { cursor: row.materialized_count, complete: true };
    }
    if (row.work_request.action !== 'execute') {
      throw new InvariantError('Initial materialization requires its original execute request.');
    }
    const trials = trialSelectionBatch(executionId, row.config, {
      manifest: row.selection_manifest,
      offset: row.materialized_count,
      limit: 250,
    }).map((trial, index) => ({
      trial_id: trial.trial_id,
      ordinal: row.materialized_count + index,
      scenario_index: row.config.scenarios.findIndex(
        (scenario) => scenario.id === trial.scenario_id,
      ),
      agent_index: trial.coding_agent_index,
      repetition: trial.repetition,
    }));
    await client.execute(sql`INSERT INTO malm.attempts(org_id,execution_id,trial_id,attempt,request_id,request_sha256,scenario_index,agent_index,repetition,status)
    SELECT ${orgId}::uuid,${executionId}::uuid,s.trial_id,1,${row.work_request.request_id}::uuid,${row.work_request.request_hash},s.scenario_index,s.agent_index,s.repetition,'queued'
    FROM jsonb_to_recordset(${JSON.stringify(trials)}::jsonb) AS s(trial_id text,ordinal bigint,scenario_index int,agent_index int,repetition int)`);
    const cursor = row.materialized_count + trials.length;
    const complete = cursor === row.selection_manifest.count;
    await client.execute(
      sql`UPDATE malm.executions SET materialized_count=${cursor},is_materialized=${complete},updated_at=clock_timestamp() WHERE org_id=${orgId}::uuid AND id=${executionId}::uuid`,
    );
    return { cursor, complete };
  });

const attemptLimit = 5;

const materializationFailed = controllerFailureCauseSchema.parse({
  code: 'CONTROLLER_MATERIALIZATION_FAILED',
  message: `The server could not expand this run into trials after ${String(attemptLimit)} attempts, so it ended the run.`,
  next: 'Run the evaluation again. If it fails again, send the server operator this run ID.',
});

type Loop = Pick<
  ControllerLoop,
  'config' | 'pool' | 'shutdown' | 'report' | 'retryAfter' | 'materializationFailures'
>;

/** Log one failed attempt; end the run at the limit, else put it off and to the back of the queue. */
const recordFailure = async (
  loop: Loop,
  { org_id: org, execution_id: execution }: { org_id: string; execution_id: string },
  error: unknown,
) => {
  const attempt = (loop.materializationFailures.get(execution) ?? 0) + 1;
  loop.materializationFailures.set(execution, attempt);
  controllerLogger.error({
    event: 'controller_materialization_failed',
    organization_id: org,
    execution_id: execution,
    attempt,
    reason: String(error).slice(0, 300),
  });
  if (attempt >= attemptLimit) {
    await endExecutionWithoutSandbox(
      loop,
      { org, execution },
      { failure: 'preparation_failed', failure_cause: materializationFailed },
    );
    return;
  }
  loop.retryAfter.set('materialize:' + execution, Date.now() + 10_000);
  // Discovery takes the oldest few, so a failing run must not keep its place.
  await loop.pool.transaction(async (client) => {
    await scopeControllerSecrets(client, org);
    await client.execute(
      sql`UPDATE malm.executions SET updated_at=clock_timestamp() WHERE org_id=${org}::uuid AND id=${execution}::uuid`,
    );
  });
};

/** One run that cannot be expanded must not stop the pass for every other one. */
export const materializePendingExecutions = async (loop: Loop) => {
  const { pool, shutdown, retryAfter, report } = loop;
  for (const item of await pendingControllerMaterializations(pool)) {
    shutdown.signal.throwIfAborted();
    if (retryAfter.has('materialize:' + item.execution_id)) {
      continue;
    }
    try {
      await materializeControllerExecution(pool, item.org_id, item.execution_id);
    } catch (error) {
      await recordFailure(loop, item, error).catch(report);
    }
  }
};
