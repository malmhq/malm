import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { toJsonValue } from '@malm/contracts';
import { controllerExecutionActionSchema } from '@malm/eval-contracts';
import type { Transaction } from '../../../database/connection.ts';
import { withControllerAction } from './actions/ownership.ts';
import { onlyReportRemains } from './actions/report.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { isUnrecoverableControllerError } from './diagnostics.ts';
import { ensureControllerExecutionState } from './execution-state.ts';
import type { ControllerLoop } from './loop-state.ts';
import { pinnedControllerRuntime } from './release.ts';
import { controllerLaunchFactSchema } from './config.schema.ts';
import { controllerAttemptDirectory } from './runtime.ts';
import { removeDeliveredCredentials } from './runtime/credentials.ts';
import { optionalControllerFact } from './state.ts';
import { removeProviderSandbox } from './release-replaced-provider.ts';
import {
  controllerReleaseReplacedCause,
  currentActionRowSchema,
  heldAttemptRowSchema,
  releasedAttemptRowSchema,
  unclaimedExecutionRowSchema,
} from './release-replaced.schema.ts';
import { controllerLogger } from '../../../observability/logger.ts';

type Action = z.infer<typeof controllerExecutionActionSchema>;

/** Attempts this controller still holds for the execution, including unacknowledged releases. */
const readHeldAttempts = async (pool: ControllerLoop['pool'], { scope }: Action) =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, scope.org_id);
    const rows = await client.execute(sql`SELECT org_id,execution_id,trial_id,attempt,request_id,
      controller_id,sandbox,launch_intent FROM malm.attempts
      WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid
        AND controller_id=${scope.controller_id}::uuid
        AND (released_at IS NULL OR capture->>'release_receipt_pending'='true')
      ORDER BY trial_id,attempt`);
    return heldAttemptRowSchema
      .array()
      .parse(rows.rows)
      .map(({ sandbox, launch_intent, ...held }) => ({
        scope: held,
        sandbox,
        launch_intent,
      }));
  });

/** Release queued attempts so admission never starts more work for this execution. */
const releaseQueuedAttempts = (client: Transaction, scope: Action['scope'], status: string) =>
  client.execute(
    sql`UPDATE malm.attempts SET status=${status},released_at=clock_timestamp(),updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid AND request_id=${scope.request_id}::uuid AND status='queued' AND controller_id IS NULL AND released_at IS NULL`,
  );

/** Release each held attempt with the cause and return its capture reservation. */
const releaseHeldAttempts = async (client: Transaction, scope: Action['scope'], status: string) => {
  const held = await client.execute(sql`SELECT trial_id,attempt,
    COALESCE((capture->>'reserved_bytes')::bigint,0) AS bytes,
    COALESCE((capture->>'reserved_operations')::int,0) AS operations
    FROM malm.attempts WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid
      AND controller_id=${scope.controller_id}::uuid AND released_at IS NULL FOR UPDATE`);
  for (const attempt of releasedAttemptRowSchema.array().parse(held.rows)) {
    const failure = {
      protocol: 'trial_execution_failed_v1',
      scope: {
        org_id: scope.org_id,
        execution_id: scope.execution_id,
        trial_id: attempt.trial_id,
        attempt: attempt.attempt,
        request_id: scope.request_id,
        controller_id: scope.controller_id,
      },
      cause: controllerReleaseReplacedCause,
    };
    await client.execute(
      sql`UPDATE malm.execution_states SET reserved_bytes=reserved_bytes-${attempt.bytes},reserved_operations=reserved_operations-${attempt.operations},updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid`,
    );
    await client.execute(
      sql`UPDATE malm.attempts SET status=${status},retention_state='lost',failure=${toJsonValue(failure)}::jsonb,
        capture=CASE WHEN capture IS NULL THEN NULL ELSE capture||'{"reserved_bytes":0,"reserved_operations":0}'::jsonb END,
        released_at=clock_timestamp(),updated_at=clock_timestamp()
        WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid
          AND trial_id=${attempt.trial_id} AND attempt=${attempt.attempt}`,
    );
  }
  // A committed release whose acknowledgement needs the old runtime is settled here.
  await client.execute(
    sql`UPDATE malm.attempts SET capture=jsonb_set(capture,'{release_receipt_pending}','false'::jsonb),updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid AND controller_id=${scope.controller_id}::uuid AND capture->>'release_receipt_pending'='true'`,
  );
};

const replacedAction = (action: Action) => action.failure === 'release_replaced';

type Failure = Pick<Action, 'failure' | 'failure_cause'>;

const releaseReplaced: Failure = {
  failure: 'release_replaced',
  failure_cause: controllerReleaseReplacedCause,
};

/** Record the cause on the action and end the execution with it. */
const closeExecution = async (
  client: Transaction,
  action: Action,
  { status, failure }: { status: string; failure: Failure },
) => {
  const { scope } = action;
  // A terminal execution with an `unknown` report action is settled; nothing reclaims it.
  const next = controllerExecutionActionSchema.parse({
    ...action,
    phase: 'report',
    state: 'unknown',
    ...failure,
  });
  await ensureControllerExecutionState(client, scope);
  await client.execute(
    sql`UPDATE malm.execution_states SET action=${toJsonValue(next)}::jsonb,updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid`,
  );
  await client.execute(
    sql`UPDATE malm.executions SET status=${status},updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND id=${scope.execution_id}::uuid`,
  );
};

/** Release every held attempt and close the action and execution with the cause. Idempotent. */
const settleReplacedExecution = (pool: ControllerLoop['pool'], action: Action) =>
  withControllerAction(pool, action.scope, async (client, row, current) => {
    if (replacedAction(current)) {
      return;
    }
    const { scope } = current;
    const status = row.cancelled ? 'cancelled' : 'failed';
    await releaseQueuedAttempts(client, scope, status);
    await releaseHeldAttempts(client, scope, status);
    // A review still waiting would be offered to the controller forever.
    await client.execute(
      sql`UPDATE malm.trial_actions SET state=${status},automatic_action=NULL WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid AND request_id=${scope.request_id}::uuid AND state IN ('queued','requested','unknown')`,
    );
    await closeExecution(client, current, { status, failure: releaseReplaced });
  });

/**
 * End a run that holds no sandbox, whatever action it has: one no controller had claimed, or one
 * whose trials could not be expanded. Only its queued attempts go.
 */
export const endExecutionWithoutSandbox = (
  { config, pool }: Pick<ControllerLoop, 'config' | 'pool'>,
  { org, execution }: { org: string; execution: string },
  failure: Failure = releaseReplaced,
) =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, org);
    const rows = await client.execute(sql`SELECT e.org_id,e.evaluation_id,e.id AS execution_id,
        r.id AS request_id,(r.request->>'action_revision')::int AS action_revision,r.resources,
        e.cancel_requested_at IS NOT NULL AS cancelled
      FROM malm.executions e JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id
      WHERE e.org_id=${org}::uuid AND e.id=${execution}::uuid
        AND e.status NOT IN ('completed','failed','cancelled') FOR UPDATE OF e`);
    if (!rows.rows.length) {
      return;
    }
    const { resources, cancelled, ...claim } = unclaimedExecutionRowSchema.parse(rows.rows[0]);
    const action = controllerExecutionActionSchema.parse({
      protocol: 'controller_execution_action_v1',
      scope: { ...claim, controller_id: config.CONTROLLER_ID },
      phase: 'report',
      state: 'unknown',
      artifact_sha256: config.CONTROLLER_RUNTIME_SHA256,
      resources,
    });
    const status = cancelled ? 'cancelled' : 'failed';
    await releaseQueuedAttempts(client, action.scope, status);
    await closeExecution(client, action, { status, failure });
  });

/** Remove every provider sandbox the execution provably owns; leave and report the rest. */
const removeExecutionResources = async (loop: ControllerLoop, action: Action) => {
  const { config, pool } = loop;
  for (const held of await readHeldAttempts(pool, action)) {
    const root = controllerAttemptDirectory(config, held.scope);
    const fact = await optionalControllerFact(
      join(root, 'launch-intent.json'),
      controllerLaunchFactSchema,
    );
    if (fact) {
      await removeProviderSandbox(config, fact.operation, held.sandbox);
    }
    // Its release is gone, so the attempt can never be captured.
    await removeDeliveredCredentials(root);
  }
};

/** Clean up and end one execution pinned to a release this controller no longer has. */
const endReplacedExecution = async (loop: ControllerLoop, action: Action) => {
  const { config, pool } = loop;
  await withControllerAction(pool, action.scope, (client, row) =>
    releaseQueuedAttempts(client, action.scope, row.cancelled ? 'cancelled' : 'failed'),
  );
  await removeExecutionResources(loop, action);
  await settleReplacedExecution(pool, action);
  controllerLogger.error({
    event: 'controller_release_replaced',
    ...controllerReleaseReplacedCause,
    organization_id: action.scope.org_id,
    execution_id: action.scope.execution_id,
    artifact_sha256: action.artifact_sha256,
    controller_id: config.CONTROLLER_ID,
  });
};

/** True only when the pinned release is not installed in this controller's image. */
const releaseMissing = async (config: ExecutionControllerConfig, artifact: string) => {
  if (artifact === config.CONTROLLER_RUNTIME_SHA256) {
    return false;
  }
  try {
    await pinnedControllerRuntime(config, artifact);
    return false;
  } catch (error) {
    if (isUnrecoverableControllerError(error) && error.code === 'CONTROLLER_RELEASE_MISSING') {
      return true;
    }
    throw error;
  }
};

/** Every unfinished execution of this controller pinned to another release, held attempts or not. */
const replacedExecutions = async ({ config, pool }: ControllerLoop) => {
  const found = new Map<string, string>();
  for (let after: string | null = null, more = true; more;) {
    const { rows }: { rows: Record<string, unknown>[] } =
      await pool.execute(sql`SELECT * FROM malm.pending_controller_replaced_executions(
      ${config.CONTROLLER_ID}::uuid, ${config.CONTROLLER_RUNTIME_SHA256}, ${after}::uuid, 32)`);
    for (const row of rows) {
      after = String(row['execution_id']);
      found.set(after, String(row['org_id']));
    }
    more = rows.length === 32;
  }
  return found;
};

/** The current request's action this controller owns, and whether the run predates the agent shape. */
const currentAction = (loop: ControllerLoop, org: string, execution: string) =>
  loop.pool.transaction(async (client) => {
    await scopeControllerSecrets(client, org);
    const rows = await client.execute(sql`SELECT s.action,
        e.sealed_config_sha256 IS NOT NULL AS old_shape FROM malm.executions e
      LEFT JOIN malm.execution_states s ON s.org_id=e.org_id AND s.execution_id=e.id
        AND s.action->'scope'->>'request_id'=e.current_request_id::text
        AND s.action->'scope'->>'controller_id'=${loop.config.CONTROLLER_ID}
      WHERE e.org_id=${org}::uuid AND e.id=${execution}::uuid`);
    return currentActionRowSchema.parse(rows.rows[0]);
  });

/** Saved actions count too: a running one was already requeued unpinned, and a finished one may still have trials or reviews left. */
const pinnedToReplacedRelease = async (loop: ControllerLoop, action: Action) =>
  !replacedAction(action) && (await releaseMissing(loop.config, action.artifact_sha256));

const executionBusy = (loop: ControllerLoop, execution: string) =>
  [...loop.scopes.values()].some(({ scope }) => scope.execution_id === execution) ||
  [...loop.parentJobs.keys()].some((key) => key.includes(execution));

/**
 * The report runs no trial code: claiming it repins it to this release. A run made under the old
 * agent shape cannot write its report, since its sealed files name another config.
 */
const onlyNeedsReport = async (loop: ControllerLoop, action: Action, oldShape: boolean) =>
  !oldShape && (await onlyReportRemains(loop.pool, action.scope));

/** End the execution if it is pinned to a replaced release; true while that must wait. */
const adoptExecution = async (loop: ControllerLoop, org: string, execution: string) => {
  if (loop.retryAfter.has('replaced:' + execution)) {
    return true;
  }
  const { action, old_shape: oldShape } = await currentAction(loop, org, execution);
  if (!action) {
    if (oldShape) {
      await endExecutionWithoutSandbox(loop, { org, execution });
    }
    return false;
  }
  if (
    !(await pinnedToReplacedRelease(loop, action)) ||
    (await onlyNeedsReport(loop, action, oldShape))
  ) {
    return false;
  }
  // Its old jobs fail fast without their release; end it once they have backed off.
  if (executionBusy(loop, execution)) {
    return true;
  }
  await endReplacedExecution(loop, action);
  return false;
};

/**
 * An upgrade replaces the controller image, which keeps only its own release. Executions
 * pinned to the old release with more than their report left can never finish, so end each as
 * failed, after deleting its pods and disks. A clean pass ends the scan: new work always pins this image's release.
 */
export const endReplacedReleaseExecutions = async (loop: ControllerLoop) => {
  if (loop.replacedReleasesSettled) {
    return;
  }
  let pending = false;
  for (const [execution, org] of await replacedExecutions(loop)) {
    // One execution's failure must never stop the controller's pass for every other one.
    try {
      pending = (await adoptExecution(loop, org, execution)) || pending;
    } catch (error) {
      pending = true;
      loop.retryAfter.set('replaced:' + execution, Date.now() + 10000);
      await loop.report(error);
    }
  }
  loop.replacedReleasesSettled = !pending;
};
