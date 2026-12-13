import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../../database/connection.ts';
import { ApiError, canonicalJson, toJsonValue } from '@malm/contracts';
import {
  sandboxProofSchema,
  controllerNoStartProofSchema,
  controllerRuntimeGroupId,
} from '@malm/eval-contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import { attempts, executions } from '../../database/tables/index.ts';
import {
  controllerInterruptionSchema,
  type controllerAttemptRowSchema,
} from './ownership.schema.ts';
import type { z } from 'zod';
import { scopeControllerConnections } from './credential-gates.ts';
import { ensureControllerExecutionState } from './execution-state.ts';
import { attemptKey, lockAttempt, withControllerAttempt } from './ownership.ts';
import { sandbox as adapter } from './sandbox/adapter.ts';

type AttemptRow = z.infer<typeof controllerAttemptRowSchema>;

type NoStartProof = z.infer<typeof controllerNoStartProofSchema>;

/** A stop proof must name the recorded runtime and be freshly observed. */
const stopProofStale = (row: AttemptRow, proof: z.infer<typeof sandboxProofSchema>) =>
  !row.sandbox ||
  !adapter.stopped(proof, row.sandbox) ||
  Math.abs(Date.now() - Date.parse(proof.observed_at)) > 60000;

/** Finalization remains held until the evidence acknowledgement/release protocol completes. */
export const holdTrialFinalization = (
  pool: Database,
  scope: ControllerScope,
  finalization: { proof: z.infer<typeof sandboxProofSchema>; uncertain?: boolean },
) =>
  withControllerAttempt(pool, scope, async (client, row) => {
    const uncertain = finalization.uncertain ?? false;
    const proof = sandboxProofSchema.parse(finalization.proof);
    if (stopProofStale(row, proof)) {
      throw new ApiError(
        409,
        'ATTEMPT_STOP_UNCONFIRMED',
        'Current runtime stop proof is required before finalization.',
      );
    }
    await client
      .update(attempts)
      .set({
        status:
          row.capture?.state === 'applied' ? (uncertain ? 'unknown' : row.status) : 'finalizing',
        ...(uncertain && !controllerInterruptionSchema.safeParse(row.safe_failure).success
          ? {
              failure: {
                protocol: 'controller_interrupted_runtime_v1' as const,
                scope,
                proof,
              },
            }
          : {}),
        updated_at: sql`clock_timestamp()`,
      })
      .where(attemptKey(scope));
    await client
      .update(executions)
      .set({
        status: sql`CASE WHEN cancel_requested_at IS NOT NULL THEN 'stopping' WHEN EXISTS(SELECT 1 FROM malm.attempts a WHERE a.org_id=${scope.org_id} AND a.execution_id=${scope.execution_id} AND a.request_id=${scope.request_id} AND a.released_at IS NULL AND (a.trial_id<>${scope.trial_id} OR a.attempt<>${scope.attempt})) THEN 'running' ELSE 'finalizing' END`,
        updated_at: sql`clock_timestamp()`,
      })
      .where(and(eq(executions.org_id, scope.org_id), eq(executions.id, scope.execution_id)));
  });

export const markTrialUncertain = (pool: Database, scope: ControllerScope) =>
  withControllerAttempt(pool, scope, async (client, row) => {
    if (['completed', 'failed', 'cancelled'].includes(row.status)) {
      return;
    }
    await client
      .update(attempts)
      .set({ status: 'unknown', updated_at: sql`clock_timestamp()` })
      .where(attemptKey(scope));
  });

/** The runtime group, systemd unit and its slice must all name this attempt. */
const noStartUnitMismatch = (scope: ControllerScope, proof: NoStartProof) => {
  const scopeHash = canonicalJson(toJsonValue(scope)).hash;
  const group = proof.runtime_group;
  const unit = 'malm-kube-' + (group ? controllerRuntimeGroupId(group) : scopeHash.slice(0, 32));
  // An in_cluster host is identified by its runner field, not by the absence
  // of a systemd group; `'runner' in proof.host` narrows to that literal.
  const hostGroup = 'runner' in proof.host ? undefined : proof.host.group;
  return (
    (group && !group.some((member) => canonicalJson(toJsonValue(member)).hash === scopeHash)) ||
    proof.host.unit !== unit ||
    (hostGroup !== undefined && hostGroup !== '/system.slice/' + unit + '.service')
  );
};

const noStartProofStale = (scope: ControllerScope, proof: NoStartProof) =>
  canonicalJson(toJsonValue(proof.scope)).hash !== canonicalJson(toJsonValue(scope)).hash ||
  Math.abs(Date.now() - Date.parse(proof.observed_at)) > 60000 ||
  Math.abs(Date.now() - Date.parse(proof.host.observed_at)) > 60000;

/** Only an untouched reservation can be released without a capture. */
const unstartedReservation = (row: AttemptRow) => {
  const capture = row.capture;
  if (
    !capture ||
    capture.state !== 'reserved' ||
    capture.manifest ||
    capture.active ||
    row.checkpoint
  ) {
    throw new ApiError(
      409,
      'ATTEMPT_START_UNCERTAIN',
      'Unstarted release conflicts with retained capture state.',
    );
  }
  return capture;
};

/** No paid grant, no remaining resource: release the original reservation without a fake capture. */
export const releaseUnstartedTrial = (
  pool: Database,
  scope: ControllerScope,
  value: z.infer<typeof controllerNoStartProofSchema>,
) =>
  pool.transaction(async (client) => {
    await scopeControllerConnections(client, scope.org_id);
    const proof = controllerNoStartProofSchema.parse(value);
    const { row } = await lockAttempt(client, scope);
    const unitMismatch = noStartUnitMismatch(scope, proof);
    if (
      row.controller_id !== scope.controller_id ||
      row.controller_epoch !== scope.controller_epoch ||
      row.task_may_have_started ||
      unitMismatch ||
      noStartProofStale(scope, proof)
    ) {
      throw new ApiError(
        409,
        'ATTEMPT_START_UNCERTAIN',
        'An uncertain task grant cannot be released as unstarted.',
      );
    }
    if (row.released_at) {
      return;
    }
    const capture = unstartedReservation(row);
    await ensureControllerExecutionState(client, scope);
    await client.execute(
      sql`UPDATE malm.execution_states SET reserved_bytes=reserved_bytes-${capture.reserved_bytes},reserved_operations=reserved_operations-${capture.reserved_operations},updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid`,
    );
    await client
      .update(attempts)
      .set({
        status: sql`CASE WHEN EXISTS(SELECT 1 FROM malm.executions e WHERE e.org_id=${scope.org_id} AND e.id=${scope.execution_id} AND e.cancel_requested_at IS NOT NULL) THEN 'cancelled' ELSE 'failed' END`,
        retention_state: 'released',
        capture: { ...capture, reserved_bytes: 0, reserved_operations: 0 },
        failure: proof,
        released_at: sql`clock_timestamp()`,
        updated_at: sql`clock_timestamp()`,
      })
      .where(attemptKey(scope));
    await client.execute(
      sql`UPDATE malm.executions SET status=CASE WHEN NOT EXISTS(SELECT 1 FROM malm.attempts a WHERE a.org_id=${scope.org_id} AND a.execution_id=${scope.execution_id} AND a.request_id=${scope.request_id} AND a.released_at IS NULL) THEN CASE WHEN cancel_requested_at IS NOT NULL THEN 'cancelled' WHEN is_materialized AND NOT EXISTS(SELECT 1 FROM malm.attempts a WHERE a.org_id=${scope.org_id} AND a.execution_id=${scope.execution_id} AND a.request_id=${scope.request_id} AND a.may_have_started) THEN 'failed' ELSE 'finalizing' END ELSE status END,updated_at=clock_timestamp() WHERE org_id=${scope.org_id}::uuid AND id=${scope.execution_id}::uuid`,
    );
  });
