import { and, eq, inArray, sql } from 'drizzle-orm';
import { executionStates, trialActions } from '../../../database/tables/index.ts';
import type { Database, Transaction } from '../../../../database/connection.ts';
import { canonicalJson, sameJson, toJsonValue } from '@malm/contracts';
import {
  controllerActionClaimSchema,
  type controllerExecutionActionSchema,
  controllerSavedStoredHeadSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import {
  persistSavedAction,
  withSavedControllerAction,
  type SavedActionHold,
  type SavedActionTarget,
  type SavedReviewTarget,
} from './automatic-judge.ts';
import { staleSavedAction as stale } from './saved.ts';

type Scope = z.infer<typeof controllerActionClaimSchema>;
type Action = z.infer<typeof controllerExecutionActionSchema>;
type Head = z.infer<typeof controllerSavedStoredHeadSchema>;
type Charge = { bytes: number; operations: number };

const chargeInRange = ({ bytes, operations }: Charge) =>
  Number.isSafeInteger(bytes) && bytes >= 0 && Number.isSafeInteger(operations) && operations >= 1;

/** Every source read and output attempt is charged before leaving the organization lock. */
const requireTransferShape = (action: Action, charge: Charge) => {
  if (
    action.phase !== 'saved' ||
    action.state === 'finished' ||
    !action.saved ||
    !chargeInRange(charge)
  ) {
    throw stale();
  }
};

const ownState = (scope: Scope) =>
  and(
    eq(executionStates.org_id, scope.org_id),
    eq(executionStates.execution_id, scope.execution_id),
  );

const savedTrial = (scope: Scope, trial: string) =>
  and(
    eq(trialActions.org_id, scope.org_id),
    eq(trialActions.execution_id, scope.execution_id),
    eq(trialActions.request_id, scope.request_id),
    eq(trialActions.trial_id, trial),
  );

const chargeSavedTransfer = async (
  { client }: SavedActionHold,
  scope: Scope,
  { bytes, operations }: Charge,
) => {
  await client
    .update(executionStates)
    .set({
      uploaded_bytes: sql`${executionStates.uploaded_bytes}+${bytes}`,
      upload_operations: sql`${executionStates.upload_operations}+${operations}`,
      updated_at: sql`clock_timestamp()`,
    })
    .where(ownState(scope));
};

export const grantControllerSavedTransfer = (
  pool: Database,
  target: SavedActionTarget,
  charge: Charge,
) =>
  withSavedControllerAction(pool, target, async (hold) => {
    const { action, eligible, owner } = hold;
    const { trial } = target;
    requireTransferShape(action, charge);
    if (
      action.automatic_trial_id &&
      (!eligible || !trial || owner.source === 'action' || owner.trial_id !== trial)
    ) {
      throw stale();
    }
    await chargeSavedTransfer(hold, target.scope, charge);
  });

/** The reviewer and its sandbox are gone: publishing its result takes no concurrency slot. */
export const releaseSavedReviewSlot = (pool: Database, target: SavedReviewTarget) =>
  withSavedControllerAction(pool, target, (hold) =>
    saveRequestedAction(hold, target.scope, { ...hold.action, saved: { active: false } }),
  );

/** Automatic reviews grade only their own trial; other work must be a grade or review request. */
const gradeOutsideWork = ({ row, action, owner }: SavedActionHold, trial: string) =>
  action.automatic_trial_id
    ? action.automatic_trial_id !== trial || owner.source === 'action'
    : !['grade', 'judge'].includes(row.work_request.action);

const saveRequestedAction = async (
  { client, action, owner }: SavedActionHold,
  scope: Scope,
  next: Action,
) => {
  if (action.automatic_trial_id && owner.source !== 'action') {
    await persistSavedAction(client, scope, { owner, action: next });
    return;
  }
  await client
    .update(executionStates)
    .set({ action: next, updated_at: sql`clock_timestamp()` })
    .where(ownState(scope));
};

export const grantControllerSavedGrade = (
  pool: Database,
  target: SavedReviewTarget,
  fingerprint: string,
) =>
  withSavedControllerAction(pool, target, async (hold) => {
    const { client, row, action, eligible } = hold;
    const { scope, trial } = target;
    if (
      !/^[a-f0-9]{64}$/u.test(fingerprint) ||
      action.phase !== 'saved' ||
      gradeOutsideWork(hold, trial) ||
      !eligible
    ) {
      throw stale();
    }
    const selected = await client
      .select({ state: trialActions.state })
      .from(trialActions)
      .where(savedTrial(scope, trial))
      .for('update');
    if (selected[0]?.state !== 'queued') {
      return false;
    }
    await saveRequestedAction(hold, scope, {
      ...action,
      state: 'requested' as const,
      request_sha256: canonicalJson(toJsonValue(row.work_request)).hash,
    });
    await client
      .update(trialActions)
      .set({ state: 'requested', request_sha256: fingerprint })
      .where(savedTrial(scope, trial));
    return true;
  });

const commitSavedHead = async (client: Transaction, scope: Scope, head: Head) => {
  if (!sameJson(controllerActionClaimSchema.strip().parse(head), scope)) {
    throw stale();
  }
  const existing = await client
    .select({ outcome: trialActions.outcome })
    .from(trialActions)
    .where(
      and(
        savedTrial(scope, head.trial_id),
        eq(trialActions.attempt, head.attempt),
        sql`${trialActions.native_checkpoint}->>'sha256'=${head.source_sha256}`,
      ),
    )
    .for('update');
  if (!existing.length) {
    throw stale();
  }
  const prior = existing[0]?.outcome;
  if (prior) {
    if (!sameJson(prior, head)) {
      throw stale();
    }
    return;
  }
  const updated = await client
    .update(trialActions)
    .set({
      state: 'verified',
      checkpoint: head.checkpoint,
      outcome: head,
      committed_at: sql`COALESCE(${trialActions.committed_at},clock_timestamp())`,
    })
    .where(
      and(savedTrial(scope, head.trial_id), inArray(trialActions.state, ['requested', 'unknown'])),
    )
    .returning({ trial_id: trialActions.trial_id });
  if (!updated.length) {
    throw stale();
  }
};

export const commitControllerSavedGrade = (pool: Database, scope: Scope, input: Head) =>
  withSavedControllerAction(
    pool,
    { scope, trial: input.trial_id },
    async ({ client, action, eligible, owner }) => {
      const head = controllerSavedStoredHeadSchema.parse(input);
      if (
        (action.automatic_trial_id &&
          (action.automatic_trial_id !== head.trial_id ||
            owner.source === 'action' ||
            !eligible)) ||
        !sameJson(controllerActionClaimSchema.strip().parse(head), scope)
      ) {
        throw stale();
      }
      await commitSavedHead(client, scope, head);
    },
  );

export const closeControllerSavedGrade = (
  pool: Database,
  target: SavedReviewTarget,
  status: 'failed' | 'cancelled',
) =>
  withSavedControllerAction(pool, target, async ({ client, action }) => {
    const { scope, trial } = target;
    if (action.automatic_trial_id && action.automatic_trial_id !== trial) {
      throw stale();
    }
    await client
      .update(trialActions)
      .set({ state: status })
      .where(
        and(
          savedTrial(scope, trial),
          inArray(trialActions.state, ['queued', 'requested', 'unknown']),
        ),
      );
  });
