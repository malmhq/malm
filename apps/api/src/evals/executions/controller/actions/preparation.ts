import { sql } from 'drizzle-orm';
import type { Database, Transaction } from '../../../../database/connection.ts';
import { ApiError, sameJson, toJsonValue } from '@malm/contracts';
import type { ControllerFailureCause, preparationOptionsSchema } from '@malm/eval-contracts';
import {
  controllerActionClaimSchema,
  controllerExecutionActionSchema,
  preparedEvalCandidateSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import type { controllerActionWorkRowSchema } from './actions.schema.ts';
import { ensureControllerExecutionState } from '../execution-state.ts';
import { scopeControllerConnections } from '../credential-gates.ts';
import {
  lockControllerActionWork,
  staleControllerAction,
  withControllerAction,
} from './ownership.ts';

type Scope = z.infer<typeof controllerActionClaimSchema>;
type Action = z.infer<typeof controllerExecutionActionSchema>;
type WorkRow = z.infer<typeof controllerActionWorkRowSchema>;
type LockedAction = { row: WorkRow; action: Action };

export const claimControllerPreparation = (
  pool: Database,
  value: Scope,
  claim: { artifact: string; resources: z.infer<typeof preparationOptionsSchema>['resources'] },
) => {
  const scope = controllerActionClaimSchema.parse(value);
  return pool.transaction(async (client) => {
    await scopeControllerConnections(client, scope.org_id);
    const row = await lockControllerActionWork(client, scope);
    if (
      !row.organization_live ||
      row.cancelled ||
      row.preparation ||
      row.controller_action ||
      row.work_request.action !== 'execute' ||
      !['queued', 'preparing'].includes(row.status)
    ) {
      return null;
    }
    const action = controllerExecutionActionSchema.parse({
      protocol: 'controller_execution_action_v1',
      scope,
      phase: 'preparation',
      state: 'claimed',
      artifact_sha256: claim.artifact,
      resources: claim.resources,
      lease_expires_at: new Date(Date.now() + 120000).toISOString(),
    });
    await ensureControllerExecutionState(client, scope);
    await client.execute(
      sql`UPDATE malm.execution_states SET action=${toJsonValue(action)}::jsonb,preparation_claimed_at=CASE WHEN (${scope.action_revision}=1) THEN COALESCE(preparation_claimed_at,clock_timestamp()) ELSE preparation_claimed_at END,updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid`,
    );
    await client.execute(
      sql`UPDATE malm.executions SET status='preparing',updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND id=${scope.execution_id}::uuid`,
    );
    return action;
  });
};

/** How a preparation closes without running: the user-facing cause. */
export type PreparationClosure = {
  cause?: ControllerFailureCause | undefined;
};

const preparationNoLongerOpen = ({ row, action }: LockedAction) =>
  action.phase !== 'preparation' ||
  row.preparation ||
  row.output_reserved_bytes ||
  row.output_reserved_operations;

/** A failed or cancelled preparation keeps a selected execution moving toward its final status. */
const closedExecutionStatus = (row: WorkRow, status: 'cancelled' | 'failed') => {
  if (!row.selection_manifest) {
    return status;
  }
  return row.cancelled ? 'stopping' : 'finalizing';
};

/** The status a finished action already recorded, so a retry reports it without writing twice. */
const alreadyClosed = ({ action }: LockedAction) => {
  if (action.state !== 'finished' || !action.failure) {
    return undefined;
  }
  return action.failure === 'preparation_cancelled' ? ('cancelled' as const) : ('failed' as const);
};

/** A started attempt means this preparation is no longer the owner of the work. */
const assertNoStartedAttempt = async (client: Transaction, action: Action) => {
  const started = await client.execute(
    sql`SELECT 1 FROM malm.attempts WHERE execution_id=${action.scope.execution_id}::uuid AND org_id=${action.scope.org_id}::uuid AND controller_id IS NOT NULL LIMIT 1`,
  );
  if (started.rows.length) {
    throw staleControllerAction();
  }
};

const closePreparation = async (
  client: Transaction,
  locked: LockedAction,
  { status, closure }: { status: 'cancelled' | 'failed'; closure: PreparationClosure },
) => {
  const { row, action } = locked;
  const next = {
    ...action,
    state: 'finished' as const,
    failure:
      status === 'cancelled' ? ('preparation_cancelled' as const) : ('preparation_failed' as const),
    ...(status === 'failed' && closure.cause ? { failure_cause: closure.cause } : {}),
  };
  await client.execute(
    sql`UPDATE malm.attempts SET status=${status},released_at=clock_timestamp(),updated_at=clock_timestamp() WHERE execution_id=${action.scope.execution_id}::uuid AND org_id=${action.scope.org_id}::uuid AND request_id=${action.scope.request_id}::uuid AND status='queued' AND controller_id IS NULL AND released_at IS NULL`,
  );
  await ensureControllerExecutionState(client, action.scope);
  await client.execute(
    sql`UPDATE malm.execution_states SET action=${toJsonValue(next)}::jsonb,updated_at=clock_timestamp() WHERE org_id=${action.scope.org_id}::uuid AND execution_id=${action.scope.execution_id}::uuid`,
  );
  await client.execute(
    sql`UPDATE malm.executions SET status=${closedExecutionStatus(row, status)},updated_at=clock_timestamp() WHERE org_id=${action.scope.org_id}::uuid AND id=${action.scope.execution_id}::uuid`,
  );
};

/**
 * Close the preparation action as failed or cancelled. No in-cluster builder
 * exists any more, so nothing runs and nothing needs a stop proof.
 */
export const failControllerPreparation = (
  pool: Database,
  scope: Scope,
  closure: PreparationClosure = {},
) =>
  withControllerAction(pool, scope, async (client, row, action) => {
    const locked = { row, action };
    if (preparationNoLongerOpen(locked)) {
      throw staleControllerAction();
    }
    const closed = alreadyClosed(locked);
    if (closed) {
      return closed;
    }
    await assertNoStartedAttempt(client, action);
    const status = row.cancelled ? 'cancelled' : 'failed';
    await closePreparation(client, locked, { status, closure });
    return status;
  });

/**
 * Accept the candidate a local preparation recorded. A local build has no image
 * export or stopped pod, so this commits the candidate alone and moves the
 * action to its trials. A retried commit must present the same candidate.
 */
export const commitLocalControllerPreparation = (
  pool: Database,
  scope: Scope,
  value: z.infer<typeof preparedEvalCandidateSchema>,
) =>
  withControllerAction(pool, scope, async (client, row, action) => {
    const candidate = preparedEvalCandidateSchema.parse(value);
    if (row.preparation) {
      if (!sameJson(candidate, row.preparation)) {
        throw staleControllerAction();
      }
      return candidate;
    }
    if (action.phase !== 'preparation' || action.state !== 'claimed') {
      throw staleControllerAction();
    }
    // A local preparation launches no sandbox, so nothing is left to prove
    // stopped; the cancellation is recorded without a pod stop proof.
    if (row.cancelled) {
      await closePreparation(client, { row, action }, { status: 'cancelled', closure: {} });
      return 'cancelled' as const;
    }
    if (!row.organization_live) {
      throw new ApiError(
        409,
        'EXECUTION_PREPARATION_DENIED',
        'Preparation cannot commit under current policy.',
      );
    }
    const next = { ...action, phase: 'trials' as const, state: 'finished' as const };
    await ensureControllerExecutionState(client, scope);
    await client.execute(
      sql`UPDATE malm.execution_states SET preparation=${toJsonValue(candidate)}::jsonb,action=${toJsonValue(next)}::jsonb,updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid`,
    );
    await client.execute(
      sql`UPDATE malm.executions SET status=CASE WHEN status='unknown' THEN 'preparing' ELSE status END,updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND id=${scope.execution_id}::uuid`,
    );
    return candidate;
  });
