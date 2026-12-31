import { sql } from 'drizzle-orm';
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
  const timing = firstClaim ? sql`,claimed_at=COALESCE(claimed_at,clock_timestamp())` : sql``;
  return client.execute(sql`UPDATE malm.trial_actions SET automatic_action=${action ? toJsonValue(action) : null}::jsonb${timing}
    WHERE org_id=${scope.org_id}::uuid AND execution_id=${scope.execution_id}::uuid AND request_id=${scope.request_id}::uuid AND trial_id=${owner.trial_id}`);
};

export const pendingAutomaticReviews = async (
  pool: Database,
  controllerId: string,
  excluded: { executions: string[]; reviews: string[] } = { executions: [], reviews: [] },
) => {
  const { executions: excludedExecutions, reviews: excludedReviews } = excluded;
  const candidates = await pool.execute(sql`SELECT * FROM malm.pending_controller_reviews(
    ${controllerId}::uuid, ${sql.param(excludedExecutions)}::uuid[], ${sql.param(excludedReviews)}::text[], 32)`);
  const rows = await Promise.all(
    candidates.rows.map(async (candidate) => {
      const orgId = String(candidate['org_id']);
      const executionId = String(candidate['execution_id']);
      return pool.transaction(async (client) => {
        await scopeControllerSecrets(client, orgId);
        return client.execute(sql`SELECT e.org_id,e.evaluation_id,e.id AS execution_id,
        t.request_id,(r.request->>'action_revision')::int AS action_revision,
        ${controllerId}::uuid AS controller_id,t.trial_id
        FROM malm.trial_actions t JOIN malm.executions e ON e.org_id=t.org_id AND e.id=t.execution_id
        JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=t.request_id
        JOIN malm.attempts a ON a.org_id=t.org_id AND a.execution_id=t.execution_id
          AND a.trial_id=t.trial_id AND a.attempt=t.attempt AND a.request_id=t.request_id
        WHERE e.org_id=${orgId}::uuid AND e.id=${executionId}::uuid AND (a.controller_id=${controllerId}::uuid OR NOT malm.controller_lock_held(a.controller_id))
          AND e.id <> ALL(${sql.param(excludedExecutions)}::uuid[])
          AND (e.id::text||':'||t.trial_id) <> ALL(${sql.param(excludedReviews)}::text[])
          AND a.released_at IS NOT NULL AND t.native_checkpoint=a.checkpoint
          AND r.id=e.current_request_id AND r.kind IN ('submit','rerun')
          AND t.automatic_action IS NULL AND t.state='queued'
        -- One per execution: a hold applies to all of its reviews, and a pass claims only one.
        ORDER BY t.created_at,t.execution_id,t.trial_id LIMIT 1`);
      });
    }),
  );
  return automaticReviewCandidateSchema
    .array()
    .parse(rows.flatMap((result) => result.rows).slice(0, 32));
};

/** Reviews of one execution that may hold a sandbox at once: its concurrency, at most this. */
const reviewBound = 8;

/** Review `t` may still hold a sandbox; once its reviewer exits it is only publishing. */
const reviewing = sql`(t.automatic_action->'saved'->>'active')='true'`;

/**
 * A claimed trial still without a sandbox after this long is taken to be waiting for a full
 * provider. shortcut: a slow start also holds reviews back; record the wait itself if that shows.
 */
const trialWaitSeconds = 30;

/** Trials go first: no new review while one of the organization's trials waits for a sandbox. */
const trialWaiting = async (client: Transaction, orgId: string) => {
  const waiting = await client.execute(sql`SELECT 1 FROM malm.attempts WHERE org_id=${orgId}::uuid
    AND status='preparing' AND sandbox IS NULL AND released_at IS NULL
    AND claimed_at < clock_timestamp() - make_interval(secs => ${trialWaitSeconds}) LIMIT 1`);
  return waiting.rows.length > 0;
};

/** Publishing reviews count only past `savingBound`. */
const reviewSlotsFull = async (
  client: Transaction,
  { org_id, execution_id }: { org_id: string; execution_id: string },
) => {
  const held = await client.execute(sql`SELECT 1 FROM malm.trial_actions t
    JOIN malm.executions e ON e.org_id=t.org_id AND e.id=t.execution_id
    JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id
    WHERE t.org_id=${org_id}::uuid AND t.execution_id=${execution_id}::uuid AND t.automatic_action IS NOT NULL AND t.state IN ('queued','requested','unknown')
    HAVING count(*) FILTER (WHERE ${reviewing}) + GREATEST(count(*) FILTER (WHERE NOT ${reviewing}) - ${savingBound}, 0) >= LEAST(max((r.resources->>'concurrency')::int), ${reviewBound})`);
  return held.rows.length > 0;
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
  const selected = await client.execute(sql`SELECT 1 FROM malm.trial_actions t JOIN malm.attempts a
      ON a.org_id=t.org_id AND a.execution_id=t.execution_id AND a.trial_id=t.trial_id AND a.attempt=t.attempt
      WHERE t.org_id=${scope.org_id}::uuid AND t.execution_id=${scope.execution_id}::uuid AND t.request_id=${scope.request_id}::uuid
        AND t.trial_id=${trial} AND t.state='queued'
        AND (a.controller_id=${scope.controller_id}::uuid OR NOT malm.controller_lock_held(a.controller_id)) AND a.request_id=t.request_id AND a.released_at IS NOT NULL
        AND t.native_checkpoint=a.checkpoint`);
  // A review waits unclaimed for a free review slot, so waiting spends none of its attempts.
  // A cancelled execution drains its reviews regardless.
  return (
    selected.rows.length > 0 &&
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
