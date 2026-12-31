import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import {
  attempts,
  executionRequests,
  executions,
  trialActions,
} from '../../../database/tables/index.ts';
import type { Database, Transaction } from '../../../../database/connection.ts';
import { ApiError, canonicalJson, toJsonValue } from '@malm/contracts';
import {
  type controllerActionClaimSchema,
  controllerExecutionActionSchema,
  executionResourcesSchema,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { scopeControllerSecrets } from '../credential-gates.ts';
import { savingBound } from '../ownership.ts';
import { lockControllerActionWork } from './ownership.ts';
import { automaticReviewCandidateSchema } from './saved.schema.ts';
import type { controllerActionWorkRowSchema } from './actions.schema.ts';

type Scope = z.infer<typeof controllerActionClaimSchema>;
type Action = z.infer<typeof controllerExecutionActionSchema>;
type Work = z.infer<typeof controllerActionWorkRowSchema>;
/** The saved action a call is for; `trial` narrows it to one automatic review. */
export type SavedActionTarget = { scope: Scope; trial?: string | undefined };
/** A target that names exactly one automatic review. */
export type SavedReviewTarget = { scope: Scope; trial: string };
/** What a saved action callback holds under the action lock. */
export type SavedActionHold = {
  client: Transaction;
  row: Work;
  action: Action;
  eligible: boolean;
  owner: SavedActionOwner;
};
const stale = () =>
  new ApiError({
    status: 409,
    code: 'EXECUTION_OWNERSHIP_STALE',
    message: 'Preserve the original judge allocation.',
  });

export const automaticReviewResources = executionResourcesSchema.parse({
  concurrency: 1,
  cpu_millis: 2500,
  memory_mib: 2816,
  disk_mib: 256,
  pids: 256,
  timeout_seconds: 0,
});

/** The one persisted location of an automatic review's action: its own saved row. */
export type SavedActionOwner =
  { source: 'review'; trial_id: string; action: Action } | { source: 'action'; action: Action };

/** One authoritative owner rule; `trial` narrows automatic reviews to their own action. */
export const savedActionOwner = (row: Work, trial?: string): SavedActionOwner | null => {
  if (['execute', 'rerun'].includes(row.work_request.action)) {
    // Sibling reviews share the scope, so automatic work without a trial has no single owner.
    if (!trial) {
      return null;
    }
    const review = row.automatic_review_owner;
    if (review?.trial_id === trial) {
      return { source: 'review', trial_id: review.trial_id, action: review.action };
    }
    return null;
  }
  return row.controller_action ? { source: 'action', action: row.controller_action } : null;
};

/** Write a recovered or updated automatic action back to the exact form that owns it. */
export const persistSavedAction = (
  client: Transaction,
  scope: Scope,
  {
    owner,
    action,
    firstClaim = false,
  }: {
    owner: Exclude<SavedActionOwner, { source: 'action' }>;
    action: Action | null;
    firstClaim?: boolean;
  },
) => {
  return client
    .update(trialActions)
    .set({
      automatic_action: action,
      ...(firstClaim && {
        claimed_at: sql`COALESCE(${trialActions.claimed_at},clock_timestamp())`,
      }),
    })
    .where(
      and(
        eq(trialActions.org_id, scope.org_id),
        eq(trialActions.execution_id, scope.execution_id),
        eq(trialActions.request_id, scope.request_id),
        eq(trialActions.trial_id, owner.trial_id),
      ),
    );
};

const reviewedExecution = and(
  eq(executions.org_id, trialActions.org_id),
  eq(executions.id, trialActions.execution_id),
);

/** A review's attempt is the one its row names. */
const reviewedAttempt = and(
  eq(attempts.org_id, trialActions.org_id),
  eq(attempts.execution_id, trialActions.execution_id),
  eq(attempts.trial_id, trialActions.trial_id),
  eq(attempts.attempt, trialActions.attempt),
);

/** The attempt is released, this controller's to take, and the review saw its final checkpoint. */
const attemptReviewable = (controllerId: string) =>
  and(
    sql`(${attempts.controller_id}=${controllerId}::uuid OR NOT malm.controller_lock_held(${attempts.controller_id}))`,
    eq(attempts.request_id, trialActions.request_id),
    isNotNull(attempts.released_at),
    sql`${trialActions.native_checkpoint}=${attempts.checkpoint}`,
  );

/** How many executions one pass lists for review. */
export const reviewPageSize = 32;

/** One page of reviews that may be claimable, and every execution the page looked at. */
export const pendingAutomaticReviews = async (
  pool: Database,
  controllerId: string,
  excluded: { executions: string[]; reviews: string[] } = { executions: [], reviews: [] },
) => {
  const { executions: excludedExecutions, reviews: excludedReviews } = excluded;
  const candidates = await pool.execute(sql`SELECT * FROM malm.pending_controller_reviews(
    ${controllerId}::uuid, ${sql.param(excludedExecutions)}::uuid[], ${sql.param(excludedReviews)}::text[], ${reviewPageSize})`);
  const rows = await Promise.all(
    candidates.rows.map(async (candidate) => {
      const orgId = String(candidate['org_id']);
      const executionId = String(candidate['execution_id']);
      return pool.transaction(async (client) => {
        await scopeControllerSecrets(client, orgId);
        return (
          client
            .select({
              org_id: executions.org_id,
              evaluation_id: executions.evaluation_id,
              execution_id: executions.id,
              request_id: trialActions.request_id,
              action_revision: sql<number>`(${executionRequests.request}->>'action_revision')::int`,
              controller_id: sql<string>`${controllerId}::uuid`,
              trial_id: trialActions.trial_id,
            })
            .from(trialActions)
            .innerJoin(executions, reviewedExecution)
            .innerJoin(
              executionRequests,
              and(
                eq(executionRequests.org_id, executions.org_id),
                eq(executionRequests.id, trialActions.request_id),
              ),
            )
            .innerJoin(attempts, reviewedAttempt)
            .where(
              and(
                eq(executions.org_id, orgId),
                eq(executions.id, executionId),
                attemptReviewable(controllerId),
                sql`${executions.id} <> ALL(${sql.param(excludedExecutions)}::uuid[])`,
                sql`(${executions.id}::text||':'||${trialActions.trial_id}) <> ALL(${sql.param(excludedReviews)}::text[])`,
                eq(executionRequests.id, executions.current_request_id),
                inArray(executionRequests.kind, ['submit', 'rerun']),
                isNull(trialActions.automatic_action),
                eq(trialActions.state, 'queued'),
              ),
            )
            // One per execution: a hold applies to all of its reviews, and a pass claims only one.
            .orderBy(trialActions.created_at, trialActions.execution_id, trialActions.trial_id)
            .limit(1)
        );
      });
    }),
  );
  return {
    listed: candidates.rows.map((candidate) => String(candidate['execution_id'])),
    reviews: automaticReviewCandidateSchema.array().parse(rows.flat().slice(0, reviewPageSize)),
  };
};

/** Reviews of one execution that may hold a sandbox at once: its concurrency, at most this. */
const reviewBound = 8;

/** Review `t` may still hold a sandbox; once its reviewer exits it is only publishing. */
const reviewing = sql`(${trialActions.automatic_action}->'saved'->>'active')='true'`;

/**
 * A claimed trial still without a sandbox after this long is taken to be waiting for a full
 * provider. shortcut: a slow start also holds reviews back; record the wait itself if that shows.
 */
const trialWaitSeconds = 30;

/** Trials go first: no new review while one of the organization's trials waits for a sandbox. */
const trialWaiting = async (client: Transaction, orgId: string) => {
  const waiting = await client
    .select({ found: sql`1` })
    .from(attempts)
    .where(
      and(
        eq(attempts.org_id, orgId),
        eq(attempts.status, 'preparing'),
        isNull(attempts.sandbox),
        isNull(attempts.released_at),
        sql`${attempts.claimed_at} < clock_timestamp() - make_interval(secs => ${trialWaitSeconds})`,
      ),
    )
    .limit(1);
  return waiting.length > 0;
};

/** Publishing reviews count only past `savingBound`. */
const reviewSlotsFull = async (
  client: Transaction,
  { org_id, execution_id }: { org_id: string; execution_id: string },
) => {
  const held = await client
    .select({ found: sql`1` })
    .from(trialActions)
    .innerJoin(executions, reviewedExecution)
    .innerJoin(
      executionRequests,
      and(
        eq(executionRequests.org_id, executions.org_id),
        eq(executionRequests.id, executions.current_request_id),
      ),
    )
    .where(
      and(
        eq(trialActions.org_id, org_id),
        eq(trialActions.execution_id, execution_id),
        isNotNull(trialActions.automatic_action),
        inArray(trialActions.state, ['queued', 'requested', 'unknown']),
      ),
    )
    .having(
      sql`count(*) FILTER (WHERE ${reviewing}) + GREATEST(count(*) FILTER (WHERE NOT ${reviewing}) - ${savingBound}, 0) >= LEAST(max((${executionRequests.resources}->>'concurrency')::int), ${reviewBound})`,
    );
  return held.length > 0;
};

/** Only execute and rerun work outside a report can be reviewed, and only if no review holds it. */
const claimBlocked = (row: Work) =>
  !['execute', 'rerun'].includes(row.work_request.action) ||
  row.controller_action?.phase === 'report' ||
  row.automatic_review_owner !== null;

/** A first claim needs a review whose released attempt is still queued. */
const firstClaimAllowed = async (
  client: Transaction,
  row: Work,
  { scope, trial }: { scope: Scope; trial: string },
) => {
  const selected = await client
    .select({ found: sql`1` })
    .from(trialActions)
    .innerJoin(attempts, reviewedAttempt)
    .where(
      and(
        eq(trialActions.org_id, scope.org_id),
        eq(trialActions.execution_id, scope.execution_id),
        eq(trialActions.request_id, scope.request_id),
        eq(trialActions.trial_id, trial),
        eq(trialActions.state, 'queued'),
        attemptReviewable(scope.controller_id),
      ),
    );
  // A review waits unclaimed for a free review slot, so waiting spends none of its attempts.
  // A cancelled execution drains its reviews regardless.
  return (
    selected.length > 0 &&
    (row.cancelled ||
      !((await trialWaiting(client, scope.org_id)) || (await reviewSlotsFull(client, scope))))
  );
};

export const claimAutomaticReviewCandidate = (
  pool: Database,
  target: SavedReviewTarget,
  { artifact }: { artifact: string },
) =>
  pool.transaction(async (client) => {
    const { scope, trial } = target;
    await scopeControllerSecrets(client, scope.org_id);
    const row = await lockControllerActionWork(client, scope, trial);
    if (claimBlocked(row) || !(await firstClaimAllowed(client, row, { scope, trial }))) {
      return null;
    }
    const action = controllerExecutionActionSchema.parse({
      protocol: 'controller_execution_action_v1',
      phase: 'saved',
      state: 'claimed',
      scope,
      automatic_trial_id: trial,
      artifact_sha256: artifact,
      resources: automaticReviewResources,
      saved: { active: true },
    });
    await persistSavedAction(client, scope, {
      owner: { source: 'review', trial_id: trial, action },
      action,
      firstClaim: true,
    });
    return action;
  });

/** Automatic judges lock their own action while sharing the same immutable execution request. */
export const withSavedControllerAction = <T>(
  pool: Database,
  { scope, trial }: SavedActionTarget,
  work: (hold: SavedActionHold) => Promise<T>,
) =>
  pool.transaction(async (client) => {
    await scopeControllerSecrets(client, scope.org_id);
    const row = await lockControllerActionWork(client, scope, trial);
    const owner = savedActionOwner(row, trial);
    if (
      !owner ||
      owner.action.phase !== 'saved' ||
      canonicalJson(toJsonValue(owner.action.scope)).hash !== canonicalJson(toJsonValue(scope)).hash
    ) {
      throw stale();
    }
    const eligible =
      row.organization_live &&
      !row.cancelled &&
      owner.action.state !== 'unknown' &&
      owner.action.state !== 'finished';
    return work({ client, row, action: owner.action, eligible, owner });
  });

/** Whether the review may keep acting: its organization is live and nothing cancelled it. */
export const checkAutomaticReview = (pool: Database, scope: Scope, trial?: string) =>
  withSavedControllerAction(pool, { scope, trial }, ({ action, eligible, owner }) =>
    Promise.resolve(Boolean(action.automatic_trial_id && eligible && owner.source !== 'action')),
  );
