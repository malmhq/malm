import { and, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { controllerExecutionActionSchema } from '@malm/eval-contracts';
import type { Transaction } from '../../../database/connection.ts';
import { attempts } from '../../database/tables/attempts.ts';
import { executionStates } from '../../database/tables/execution-states.ts';
import { executions } from '../../database/tables/executions.ts';
import { trialActions } from '../../database/tables/trial-actions.ts';
import { withControllerAction } from './actions/ownership.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { ensureControllerExecutionState } from './execution-state.ts';
import type { ControllerLoop } from './loop-state.ts';
import {
  controllerReleaseReplacedCause,
  heldAttemptRowSchema,
  releasedAttemptRowSchema,
} from './release-replaced.schema.ts';

export type Action = z.infer<typeof controllerExecutionActionSchema>;
type Scope = Action['scope'];
type EndStatus = 'cancelled' | 'failed';

const now = sql`clock_timestamp()`;

const executionAttempts = (scope: Scope) =>
  and(eq(attempts.org_id, scope.org_id), eq(attempts.execution_id, scope.execution_id));

const stateRow = (scope: Scope) =>
  and(
    eq(executionStates.org_id, scope.org_id),
    eq(executionStates.execution_id, scope.execution_id),
  );

const releasePending = sql`${attempts.capture}->>'release_receipt_pending'='true'`;

/** Attempts this controller still holds for the execution, including unacknowledged releases. */
export const readHeldAttempts = async (pool: ControllerLoop['pool'], { scope }: Action) =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, scope.org_id);
    const rows = await client
      .select({
        org_id: attempts.org_id,
        execution_id: attempts.execution_id,
        trial_id: attempts.trial_id,
        attempt: attempts.attempt,
        request_id: attempts.request_id,
        controller_id: attempts.controller_id,
        sandbox: attempts.sandbox,
        launch_intent: attempts.launch_intent,
      })
      .from(attempts)
      .where(
        and(
          executionAttempts(scope),
          eq(attempts.controller_id, scope.controller_id),
          or(isNull(attempts.released_at), releasePending),
        ),
      )
      .orderBy(attempts.trial_id, attempts.attempt);
    return heldAttemptRowSchema
      .array()
      .parse(rows)
      .map(({ sandbox, launch_intent, ...held }) => ({
        scope: held,
        sandbox,
        launch_intent,
      }));
  });

/** Release queued attempts so admission never starts more work for this execution. */
export const releaseQueuedAttempts = (client: Transaction, scope: Scope, status: EndStatus) =>
  client
    .update(attempts)
    .set({ status, released_at: now, updated_at: now })
    .where(
      and(
        executionAttempts(scope),
        eq(attempts.request_id, scope.request_id),
        eq(attempts.status, 'queued'),
        isNull(attempts.controller_id),
        isNull(attempts.released_at),
      ),
    );

/** Release each held attempt with the cause and return its capture reservation. */
const releaseHeldAttempts = async (client: Transaction, scope: Scope, status: EndStatus) => {
  const held = await client
    .select({
      trial_id: attempts.trial_id,
      attempt: attempts.attempt,
      bytes: sql`COALESCE((${attempts.capture}->>'reserved_bytes')::bigint,0)`,
      operations: sql`COALESCE((${attempts.capture}->>'reserved_operations')::int,0)`,
    })
    .from(attempts)
    .where(
      and(
        executionAttempts(scope),
        eq(attempts.controller_id, scope.controller_id),
        isNull(attempts.released_at),
      ),
    )
    .for('update');
  for (const attempt of releasedAttemptRowSchema.array().parse(held)) {
    const failure = {
      protocol: 'trial_execution_failed_v1' as const,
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
    await client
      .update(executionStates)
      .set({
        reserved_bytes: sql`${executionStates.reserved_bytes}-${attempt.bytes}`,
        reserved_operations: sql`${executionStates.reserved_operations}-${attempt.operations}`,
        updated_at: now,
      })
      .where(stateRow(scope));
    await client
      .update(attempts)
      .set({
        status,
        retention_state: 'lost',
        failure,
        capture: sql`CASE WHEN ${attempts.capture} IS NULL THEN NULL ELSE ${attempts.capture}||'{"reserved_bytes":0,"reserved_operations":0}'::jsonb END`,
        released_at: now,
        updated_at: now,
      })
      .where(
        and(
          executionAttempts(scope),
          eq(attempts.trial_id, attempt.trial_id),
          eq(attempts.attempt, attempt.attempt),
        ),
      );
  }
  // A committed release whose acknowledgement needs the old runtime is settled here.
  await client
    .update(attempts)
    .set({
      capture: sql`jsonb_set(${attempts.capture},'{release_receipt_pending}','false'::jsonb)`,
      updated_at: now,
    })
    .where(
      and(
        executionAttempts(scope),
        eq(attempts.controller_id, scope.controller_id),
        releasePending,
      ),
    );
};

export const replacedAction = (action: Action) => action.failure === 'release_replaced';

export type Failure = Pick<Action, 'failure' | 'failure_cause'>;

export const releaseReplaced: Failure = {
  failure: 'release_replaced',
  failure_cause: controllerReleaseReplacedCause,
};

/** Record the cause on the action and end the execution with it. */
export const closeExecution = async (
  client: Transaction,
  action: Action,
  { status, failure }: { status: EndStatus; failure: Failure },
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
  await client
    .update(executionStates)
    .set({ action: next, updated_at: now })
    .where(stateRow(scope));
  await client
    .update(executions)
    .set({ status, updated_at: now })
    .where(and(eq(executions.org_id, scope.org_id), eq(executions.id, scope.execution_id)));
};

/** Release every held attempt and close the action and execution with the cause. Idempotent. */
export const settleReplacedExecution = (pool: ControllerLoop['pool'], action: Action) =>
  withControllerAction(pool, action.scope, async (client, row, current) => {
    if (replacedAction(current)) {
      return;
    }
    const { scope } = current;
    const status = row.cancelled ? 'cancelled' : 'failed';
    await releaseQueuedAttempts(client, scope, status);
    await releaseHeldAttempts(client, scope, status);
    // A review still waiting would be offered to the controller forever.
    await client
      .update(trialActions)
      .set({ state: status, automatic_action: null })
      .where(
        and(
          eq(trialActions.org_id, scope.org_id),
          eq(trialActions.execution_id, scope.execution_id),
          eq(trialActions.request_id, scope.request_id),
          inArray(trialActions.state, ['queued', 'requested', 'unknown']),
        ),
      );
    await closeExecution(client, current, { status, failure: releaseReplaced });
  });
