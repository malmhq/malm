import { join } from 'node:path';
import { and, eq, notInArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { controllerExecutionActionSchema } from '@malm/eval-contracts';
import { executionRequests } from '../../database/tables/execution-requests.ts';
import { executionStates } from '../../database/tables/execution-states.ts';
import { executions } from '../../database/tables/executions.ts';
import { withControllerAction } from './actions/ownership.ts';
import { onlyReportRemains } from './actions/report.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import { isUnrecoverableControllerError } from './diagnostics.ts';
import type { ControllerLoop } from './loop-state.ts';
import { pinnedControllerRuntime } from './release.ts';
import { replacedPrefix, runHeldJobs } from './requeue-pass.ts';
import { controllerLaunchFactSchema } from './config.schema.ts';
import { controllerAttemptDirectory } from './runtime.ts';
import { removeDeliveredCredentials } from './runtime/credentials.ts';
import { optionalControllerFact } from './state.ts';
import { stopUnrecordedSandbox } from './stop-unrecorded.ts';
import { removeProviderSandbox } from './release-replaced-provider.ts';
import {
  closeExecution,
  readHeldAttempts,
  releaseQueuedAttempts,
  releaseReplaced,
  replacedAction,
  settleReplacedExecution,
  type Action,
  type Failure,
} from './release-replaced-records.ts';
import {
  controllerReleaseReplacedCause,
  currentActionRowSchema,
  unclaimedExecutionRowSchema,
} from './release-replaced.schema.ts';
import { controllerLogger } from '../../../observability/logger.ts';

const ended = ['completed', 'failed', 'cancelled'] as const;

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
    // Aliased so `FOR UPDATE OF` can name it: Postgres refuses a schema-qualified name there.
    const e = alias(executions, 'e');
    const rows = await client
      .select({
        org_id: e.org_id,
        evaluation_id: e.evaluation_id,
        execution_id: e.id,
        request_id: executionRequests.id,
        action_revision: sql`(${executionRequests.request}->>'action_revision')::int`,
        resources: executionRequests.resources,
        cancelled: sql`${e.cancel_requested_at} IS NOT NULL`,
      })
      .from(e)
      .innerJoin(
        executionRequests,
        and(eq(executionRequests.org_id, e.org_id), eq(executionRequests.id, e.current_request_id)),
      )
      .where(and(eq(e.org_id, org), eq(e.id, execution), notInArray(e.status, [...ended])))
      .for('update', { of: e });
    if (!rows.length) {
      return;
    }
    const { resources, cancelled, ...claim } = unclaimedExecutionRowSchema.parse(rows[0]);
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
    } else {
      await stopUnrecordedSandbox(config, pool, held.scope);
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
    const rows = await client
      .select({
        action: executionStates.action,
        old_shape: sql`${executions.sealed_config_sha256} IS NOT NULL`,
      })
      .from(executions)
      .leftJoin(
        executionStates,
        and(
          eq(executionStates.org_id, executions.org_id),
          eq(executionStates.execution_id, executions.id),
          sql`${executionStates.action}->'scope'->>'request_id'=${executions.current_request_id}::text`,
          sql`${executionStates.action}->'scope'->>'controller_id'=${loop.config.CONTROLLER_ID}`,
        ),
      )
      .where(and(eq(executions.org_id, org), eq(executions.id, execution)));
    return currentActionRowSchema.parse(rows[0]);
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
  if (loop.retryAfter.has(replacedPrefix + execution)) {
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
  const unsettled = new Set<string>();
  const runs = [...(await replacedExecutions(loop))].map(([execution, org]) => ({
    key: replacedPrefix + execution,
    org,
    run: async () => {
      if (await adoptExecution(loop, org, execution)) {
        unsettled.add(execution);
      }
    },
  }));
  await runHeldJobs(loop, runs);
  loop.replacedReleasesSettled =
    !unsettled.size && !runs.some(({ key }) => loop.waitingJobs.has(key));
};
