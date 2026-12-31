import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Database, Transaction } from '../../../database/connection.ts';
import { ApiError, canonicalJson, toJsonValue } from '@malm/contracts';
import { controllerScopeSchema, sandboxIntentSchema, sandboxSchema } from '@malm/eval-contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import {
  attempts,
  executionRequests,
  executions,
  organizations,
} from '../../database/tables/index.ts';
import {
  controllerAttemptRowSchema,
  controllerGateRowSchema,
  controllerCapacitySchema,
} from './ownership.schema.ts';
import type { z } from 'zod';
import { initialTrialCapture } from './capture/reservation.ts';
import { controllerCredentialsLive, scopeControllerSecrets } from './credential-gates.ts';
import { names, refines } from './sandbox/identity.ts';
import { trialScopeStale, attemptNotStartable } from '../execution-errors.ts';

/**
 * Lock organization, execution and attempt in that order; no external I/O runs here. The
 * organization lock is shared: it only orders controller work against suspension, so another
 * execution of the same organization never waits for it.
 */
export const lockAttempt = async (client: Transaction, scope: ControllerScope) => {
  await scopeControllerSecrets(client, scope.org_id);
  const organization = await client
    .select({
      live: sql<boolean>`status='active'`,
    })
    .from(organizations)
    .where(eq(organizations.id, scope.org_id))
    .for('share');
  // Aliased so `FOR UPDATE OF` can name it: Postgres refuses a schema-qualified name there.
  const e = alias(executions, 'e');
  const execution = await client
    .select({
      live: sql<boolean>`${e.is_materialized} AND ${e.cancel_requested_at} IS NULL AND ${e.status} IN ('queued','preparing','running') AND ${executionRequests.kind} IN ('submit','rerun')`,
    })
    .from(e)
    .innerJoin(
      executionRequests,
      and(eq(executionRequests.org_id, e.org_id), eq(executionRequests.id, e.current_request_id)),
    )
    .where(
      and(
        eq(e.org_id, scope.org_id),
        eq(e.id, scope.execution_id),
        eq(e.current_request_id, scope.request_id),
      ),
    )
    .for('update', { of: e });
  const attempt = await client
    .select({
      controller_id: attempts.controller_id,
      status: attempts.status,
      released_at: attempts.released_at,
      launch_intent: attempts.launch_intent,
      task_may_have_started: attempts.may_have_started,
      sandbox: attempts.sandbox,
      retention_state: attempts.retention_state,
      capture: attempts.capture,
      checkpoint: attempts.checkpoint,
      // Read as plain JSON: the row schema below accepts any recorded failure.
      safe_failure: sql<unknown>`${attempts.failure}`,
    })
    .from(attempts)
    .where(attemptKey(scope))
    .for('update');
  if (!organization.length || !execution.length || !attempt.length) {
    throw trialScopeStale('Controller attempt identity is unavailable.');
  }
  return {
    row: controllerAttemptRowSchema.parse(attempt[0]),
    eligible:
      controllerGateRowSchema.parse(organization[0]).live &&
      controllerGateRowSchema.parse(execution[0]).live,
  };
};

export const attemptKey = (scope: ControllerScope) =>
  and(
    eq(attempts.org_id, scope.org_id),
    eq(attempts.execution_id, scope.execution_id),
    eq(attempts.trial_id, scope.trial_id),
    eq(attempts.attempt, scope.attempt),
    eq(attempts.request_id, scope.request_id),
  );

/**
 * How many attempts of an execution may save evidence without a trial slot, and how many finished
 * reviews may publish without a review slot; also how many captures a controller runs at once.
 */
export const savingBound = 4;

/** The agent's run is over and its outcome known: only the evidence of attempt `a` is left. */
const savingAttempt = sql`(a.status IN ('completed','failed','cancelled') OR
  (a.status='finalizing' AND a.failure->>'protocol' IS DISTINCT FROM 'controller_interrupted_runtime_v1'))`;

/** What counts against `settings.concurrency` of execution `e`: saving attempts only past the bound. */
export const slotsHeld = sql`(SELECT count(*) FILTER (WHERE NOT ${savingAttempt})
  + GREATEST(count(*) FILTER (WHERE ${savingAttempt}) - ${savingBound}, 0)
  FROM malm.attempts a WHERE a.org_id=e.org_id AND a.execution_id=e.id
    AND a.controller_id IS NOT NULL AND a.released_at IS NULL)`;

/** The execution's slot limit and how many of its attempts hold one. */
export const readTrialCapacity = async (
  client: Transaction,
  { org_id, execution_id }: { org_id: string; execution_id: string },
) => {
  // `slotsHeld` names the execution `e`.
  const e = alias(executions, 'e');
  const rows = await client
    .select({
      execution_capacity: sql`(${executionRequests.resources}->>'concurrency')::numeric`,
      execution_held: sql`${slotsHeld}`,
    })
    .from(e)
    .innerJoin(
      executionRequests,
      and(eq(executionRequests.org_id, e.org_id), eq(executionRequests.id, e.current_request_id)),
    )
    .where(and(eq(e.org_id, org_id), eq(e.id, execution_id)));
  return controllerCapacitySchema.parse(rows[0]);
};

/** One database mark per job: a claim marks the attempt taken, and a held mark makes others skip it. */
export const claimTrialAttempt = async (pool: Database, value: ControllerScope) => {
  const claim = controllerScopeSchema.parse(value);
  return pool.transaction(async (client) => {
    await scopeControllerSecrets(client, claim.org_id);
    const { row, eligible } = await lockAttempt(client, claim);
    await client
      .update(executions)
      .set({ last_admission_at: sql`clock_timestamp()` })
      .where(and(eq(executions.org_id, claim.org_id), eq(executions.id, claim.execution_id)));
    if (!eligible || row.controller_id || row.status !== 'queued' || row.released_at) {
      return null;
    }
    const capacity = await readTrialCapacity(client, claim);
    if (capacity.execution_held >= capacity.execution_capacity) {
      return null;
    }
    await client
      .update(attempts)
      .set({
        controller_id: claim.controller_id,
        status: 'preparing',
        retention_state: 'reserved',
        capture: initialTrialCapture(),
        claimed_at: sql`clock_timestamp()`,
        updated_at: sql`clock_timestamp()`,
      })
      .where(attemptKey(claim));
    await client
      .update(executions)
      .set({ status: 'preparing', updated_at: sql`clock_timestamp()` })
      .where(
        and(
          eq(executions.org_id, claim.org_id),
          eq(executions.id, claim.execution_id),
          eq(executions.status, 'queued'),
        ),
      );
    return claim;
  });
};

/** Matching identity permits observation; new work needs a live gate. */
export const withControllerAttempt = async <T>(
  pool: Database,
  value: ControllerScope,
  work: (
    client: Transaction,
    row: z.infer<typeof controllerAttemptRowSchema>,
    startable: boolean,
  ) => Promise<T>,
) => {
  const scope = controllerScopeSchema.parse(value);
  return pool.transaction(async (client) => {
    const { row, eligible } = await lockAttempt(client, scope);
    if (row.controller_id !== scope.controller_id || row.released_at) {
      throw trialScopeStale();
    }
    return work(
      client,
      row,
      eligible && !['unknown', 'stopping', 'cancelled', 'completed', 'failed'].includes(row.status),
    );
  });
};

/** Persist the exact launch before sandbox I/O; changing an existing intent conflicts. */
export const pinTrialLaunch = async (
  pool: Database,
  scope: ControllerScope,
  value: z.infer<typeof sandboxIntentSchema>,
) => {
  const intent = sandboxIntentSchema.parse(value);
  return withControllerAttempt(pool, scope, async (client, row, startable) => {
    if (!startable || !(await controllerCredentialsLive(client, scope))) {
      throw attemptNotStartable('Cancellation or policy prevents this launch.');
    }
    if (row.launch_intent) {
      if (
        canonicalJson(toJsonValue(row.launch_intent)).hash !==
        canonicalJson(toJsonValue(intent)).hash
      ) {
        throw new ApiError({
          status: 409,
          code: 'ATTEMPT_LAUNCH_CONFLICT',
          message: 'Attempt already has a different launch intent.',
        });
      }
      return row.launch_intent;
    }
    await client
      .update(attempts)
      .set({ launch_intent: intent, retention_state: 'held', updated_at: sql`clock_timestamp()` })
      .where(attemptKey(scope));
    return intent;
  });
};

/** A delayed acknowledgement can record facts, but cannot replace a recorded runtime. */
export const recordTrialSandbox = async (
  pool: Database,
  scope: ControllerScope,
  value: z.infer<typeof sandboxSchema>,
) => {
  const identity = sandboxSchema.parse(value);
  return withControllerAttempt(pool, scope, async (client, row) => {
    if (
      !row.launch_intent ||
      !names(row.launch_intent, identity) ||
      (row.sandbox && !refines(row.sandbox, identity))
    ) {
      throw new ApiError({
        status: 409,
        code: 'ATTEMPT_RUNTIME_CONFLICT',
        message: 'Observed runtime differs from the recorded attempt.',
      });
    }
    await client
      .update(attempts)
      .set({ sandbox: identity, updated_at: sql`clock_timestamp()` })
      .where(attemptKey(scope));
    return identity;
  });
};

/** A started, unplaced or changed runtime never receives another launch grant. */
const launchGrantRefused = (
  row: z.infer<typeof controllerAttemptRowSchema>,
  identity: z.infer<typeof sandboxSchema>,
) =>
  row.status !== 'preparing' ||
  row.task_may_have_started ||
  !row.sandbox ||
  canonicalJson(toJsonValue(row.sandbox)).hash !== canonicalJson(toJsonValue(identity)).hash;

/** Commit one launch grant after placement; a lost reply never permits a second grant. */
export const grantTrialStart = async (
  pool: Database,
  scope: ControllerScope,
  grant: { identity: z.infer<typeof sandboxSchema>; assertLive?: () => void },
) => {
  const identity = sandboxSchema.parse(grant.identity);
  const assertLive = grant.assertLive;
  return withControllerAttempt(pool, scope, async (client, row, startable) => {
    if (!startable || launchGrantRefused(row, identity)) {
      throw attemptNotStartable('This attempt cannot receive another launch grant.');
    }
    if (!(await controllerCredentialsLive(client, scope))) {
      throw attemptNotStartable(
        'An original target credential is unavailable or overlaps an observer secret. Restore approved access before starting a new attempt.',
      );
    }
    assertLive?.();
    await client
      .update(attempts)
      .set({
        status: 'running',
        may_have_started: true,
        started_at: sql`clock_timestamp()`,
        updated_at: sql`clock_timestamp()`,
      })
      .where(attemptKey(scope));
    await client
      .update(executions)
      .set({
        status: 'running',
        updated_at: sql`clock_timestamp()`,
      })
      .where(and(eq(executions.org_id, scope.org_id), eq(executions.id, scope.execution_id)));
    assertLive?.();
    return identity;
  });
};
