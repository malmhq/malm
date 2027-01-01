import {
  and,
  eq,
  exists,
  isNotNull,
  isNull,
  notInArray,
  sql,
  type SQL,
  type SQLWrapper,
} from 'drizzle-orm';
import type { ControllerScope } from '@malm/eval-contracts';
import type { Transaction } from '../../../database/connection.ts';
import { attempts } from '../../database/tables/attempts.ts';
import { executionStates } from '../../database/tables/execution-states.ts';
import { executions } from '../../database/tables/executions.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';

export type AttemptRef = Pick<ControllerScope, 'org_id' | 'execution_id' | 'trial_id' | 'attempt'>;

export const now = sql`clock_timestamp()`;
export const ended = ['completed', 'failed', 'cancelled'] as const;

export const attemptRow = (scope: AttemptRef) =>
  and(
    eq(attempts.org_id, scope.org_id),
    eq(attempts.execution_id, scope.execution_id),
    eq(attempts.trial_id, scope.trial_id),
    eq(attempts.attempt, scope.attempt),
  );

export const executionRow = (scope: Pick<ControllerScope, 'org_id' | 'execution_id'>) =>
  and(eq(executions.org_id, scope.org_id), eq(executions.id, scope.execution_id));

export const stateRow = (scope: Pick<ControllerScope, 'org_id' | 'execution_id'>) =>
  and(
    eq(executionStates.org_id, scope.org_id),
    eq(executionStates.execution_id, scope.execution_id),
  );

/**
 * A job is reset only while it is this controller's or its controller is gone: one that came back
 * during the provider call may be running the job again.
 */
export const requeueAllowed = (holder: SQLWrapper, config: ExecutionControllerConfig) =>
  sql`((${holder})::uuid=${config.CONTROLLER_ID}::uuid OR NOT malm.controller_lock_held((${holder})::uuid))`;

/** Return the capture reservation the old run held before its row is reset. */
const returnReservation = async (client: Transaction, scope: AttemptRef, held: SQL | undefined) => {
  const [reserved] = await client
    .select({
      bytes: sql<string>`COALESCE((${attempts.capture}->>'reserved_bytes')::bigint,0)`,
      operations: sql<string>`COALESCE((${attempts.capture}->>'reserved_operations')::bigint,0)`,
    })
    .from(attempts)
    .where(held)
    .for('update');
  if (reserved) {
    await client
      .update(executionStates)
      .set({
        reserved_bytes: sql`${executionStates.reserved_bytes}-${reserved.bytes}::bigint`,
        reserved_operations: sql`${executionStates.reserved_operations}-${reserved.operations}::bigint`,
        updated_at: now,
      })
      .where(stateRow(scope));
  }
};

/** Put a held attempt back in the queue, or end it when its execution was cancelled. */
export const resetAttempt = async (
  client: Transaction,
  config: ExecutionControllerConfig,
  scope: AttemptRef,
) => {
  const held = and(
    attemptRow(scope),
    isNotNull(attempts.controller_id),
    requeueAllowed(attempts.controller_id, config),
    isNull(attempts.released_at),
    notInArray(attempts.status, [...ended]),
  );
  const queued = and(
    attemptRow(scope),
    eq(attempts.status, 'queued'),
    isNull(attempts.released_at),
  );
  // Lock the run before its attempt, as every attempt write does.
  await client
    .select({ id: executions.id })
    .from(executions)
    .where(executionRow(scope))
    .for('update');
  await returnReservation(client, scope, held);
  await client
    .update(attempts)
    .set({
      status: 'queued',
      controller_id: null,
      claimed_at: null,
      started_at: null,
      launch_intent: null,
      sandbox: null,
      may_have_started: false,
      failure: null,
      capture: null,
      facts: null,
      checkpoint: null,
      retention_state: 'none',
      updated_at: now,
    })
    .where(held);
  // A cancelled execution never admits the attempt again and its report waits on every
  // unreleased attempt, so the reset attempt ends cancelled like an unclaimed one at cancel.
  await client
    .update(attempts)
    .set({ status: 'cancelled', released_at: now, updated_at: now })
    .where(
      and(
        queued,
        isNull(attempts.controller_id),
        exists(
          client
            .select({ id: executions.id })
            .from(executions)
            .where(and(executionRow(scope), isNotNull(executions.cancel_requested_at))),
        ),
      ),
    );
  // Saving the last trial's evidence left the run `finalizing`, which is offered no work.
  await client
    .update(executions)
    .set({ status: 'queued', updated_at: now })
    .where(
      and(
        executionRow(scope),
        eq(executions.status, 'finalizing'),
        exists(client.select({ attempt: attempts.attempt }).from(attempts).where(queued)),
      ),
    );
};
