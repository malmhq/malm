import { DrizzleQueryError } from 'drizzle-orm';
import type { z } from 'zod';
import { ApiError, ObjectStoreError } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import type { controllerExecutionActionSchema } from '@malm/eval-contracts';
import type { ControllerLoop } from './loop-state.ts';
import { runControllerPreparation } from './preparation/main.ts';
import { runControllerReport } from './report/main.ts';
import { settleFailingControllerReport } from './actions/report.ts';
import { describeControllerFailure, isUnrecoverableControllerError } from './diagnostics.ts';
import { requeueAction } from './requeue.ts';
import { activeAutomaticReviews, automaticReviewKey } from './reviews.ts';
import { failExhaustedSavedAction, runControllerSaved } from './saved/main.ts';
import { ReviewRefusedForRoom } from './saved/publish.ts';
import { controllerLogger } from '../../../observability/logger.ts';

const savedActionAttempts = 3;
const fullProviderPauseMs = 30_000;

type ParentAction = z.infer<typeof controllerExecutionActionSchema>;

/** Track the action's key and log a review start. */
const reserveParentAction = (
  loop: ControllerLoop,
  { action, key }: { action: ParentAction; key: string },
) => {
  const { parentActions } = loop;
  const reviewTrial = action.automatic_trial_id;
  parentActions.add(key);
  if (reviewTrial) {
    controllerLogger.info({
      event: 'controller_automatic_review',
      state: 'started',
      organization_id: action.scope.org_id,
      execution_id: action.scope.execution_id,
      trial_id: reviewTrial,
      active_reviews: activeAutomaticReviews(parentActions),
    });
  }
};

const networkErrorCodes = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

/** The database or object storage is unreachable: nothing about the action itself failed. */
const isOutage = (error: unknown) =>
  error instanceof DrizzleQueryError ||
  (error instanceof ObjectStoreError && error.code === 'object_store_unavailable') ||
  (error instanceof ApiError && error.status === 503) ||
  networkErrorCodes.has(errorCode(error) ?? '');

/** Whether a failed action is closed instead of run again. */
const closes = (action: ParentAction, error: unknown, failures: number) =>
  action.phase === 'saved' &&
  (isUnrecoverableControllerError(error) || failures >= savedActionAttempts);

/**
 * Count this failure against the action's attempts; an outage never counts for a manual saved one.
 * A report counts every failure, outages too, against its own longer limit.
 */
const countFailure = (
  loop: ControllerLoop,
  { action, error, key }: { action: ParentAction; error: unknown; key: string },
) => {
  const manualExempt = action.phase === 'saved' && !action.automatic_trial_id && isOutage(error);
  // A job stopped by this controller's shutdown did not fail; the next controller reruns it.
  const stopped = !action.automatic_trial_id && loop.shutdown.signal.aborted;
  // A review a full provider refused only waits in the queue.
  const refused = error instanceof ReviewRefusedForRoom;
  if ([action.phase === 'preparation', manualExempt, stopped, refused].includes(true)) {
    return 0;
  }
  const failures = (loop.automaticReviewFailures.get(key) ?? 0) + 1;
  loop.automaticReviewFailures.set(key, failures);
  return failures;
};

/** True when a failed report ended its run instead of running again. */
const endFailingReport = async (
  { config, pool }: ControllerLoop,
  { action, error, failures }: { action: ParentAction; error: unknown; failures: number },
) =>
  action.phase === 'report' &&
  failures > 0 &&
  (await settleFailingControllerReport(pool, action.scope, {
    failures,
    cause: describeControllerFailure(config, error),
  }));

/**
 * A failed job runs again from the start: reset it in place. A saved action (grade, review,
 * render) that has failed too often, or whose failure a retry cannot fix (a missing plan login),
 * is closed as failed instead, so its execution can settle.
 */
const settleFailedParentAction = async (
  loop: ControllerLoop,
  {
    action,
    key,
    reviewTrial,
    error,
  }: { action: ParentAction; key: string; reviewTrial: string | null; error: unknown },
) => {
  const { config, pool, automaticReviewFailures, report } = loop;
  const failures = countFailure(loop, { action, error, key });
  try {
    if (await endFailingReport(loop, { action, error, failures })) {
      automaticReviewFailures.delete(key);
      return;
    }
    if (closes(action, error, failures)) {
      const cause = describeControllerFailure(config, error);
      await failExhaustedSavedAction(pool, action, cause);
      automaticReviewFailures.delete(key);
      controllerLogger.error({
        event: reviewTrial ? 'controller_automatic_review' : 'controller_saved_action',
        state: 'failed',
        code: cause.code,
        message: cause.message,
        organization_id: action.scope.org_id,
        execution_id: action.scope.execution_id,
        trial_id: reviewTrial,
        controller_id: action.scope.controller_id,
      });
      return;
    }
    await requeueAction(config, pool, {
      org_id: action.scope.org_id,
      execution_id: action.scope.execution_id,
      trial_id: reviewTrial,
      ownedBy: config.CONTROLLER_ID,
    });
  } catch (settleError) {
    await report(settleError, action.scope, reviewTrial ?? undefined);
  }
};

/** A full provider is expected: the review only waits, so it is no error to inspect. */
const reportFailure = async (loop: ControllerLoop, action: ParentAction, error: unknown) => {
  if (!(error instanceof ReviewRefusedForRoom)) {
    await loop.report(error, action.scope, action.automatic_trial_id ?? undefined);
    return;
  }
  controllerLogger.info({
    event: 'controller_automatic_review',
    state: 'requeued',
    message: error.message,
    organization_id: action.scope.org_id,
    execution_id: action.scope.execution_id,
    trial_id: action.automatic_trial_id,
  });
};

/** Run a claimed parent action and back its key off after a failure. */
export const launchParentAction = (loop: ControllerLoop, action: ParentAction) => {
  const {
    config,
    pool,
    store,
    shutdown,
    parentActions,
    parentJobs,
    retryAfter,
    automaticReviewFailures,
  } = loop;
  const reviewTrial = action.automatic_trial_id ?? null;
  const key = reviewTrial
    ? automaticReviewKey(action.scope.execution_id, reviewTrial)
    : 'parent:' + action.scope.execution_id;
  let retryDelay = reviewTrial ? 0 : 10000;
  reserveParentAction(loop, { action, key });
  const runSaved = () =>
    runControllerSaved({ config, pool, store }, action, {
      signal: shutdown.signal,
      concurrency: Math.max(1, action.resources.concurrency),
    });
  const run = () => {
    if (action.phase === 'preparation') {
      return runControllerPreparation({ config, pool, store, action, signal: shutdown.signal });
    }
    if (action.phase === 'saved') {
      return runSaved();
    }
    return runControllerReport({ config, pool, store, action, signal: shutdown.signal });
  };
  const job = run()
    .then(() => {
      automaticReviewFailures.delete(key);
    })
    .catch(async (error: unknown) => {
      retryDelay = error instanceof ReviewRefusedForRoom ? fullProviderPauseMs : 10000;
      await reportFailure(loop, action, error);
      await settleFailedParentAction(loop, { action, key, reviewTrial, error });
    })
    .finally(() => {
      parentActions.delete(key);
      parentJobs.delete(key);
      if (reviewTrial) {
        controllerLogger.info({
          event: 'controller_automatic_review',
          state: 'finished',
          organization_id: action.scope.org_id,
          execution_id: action.scope.execution_id,
          trial_id: reviewTrial,
          active_reviews: activeAutomaticReviews(parentActions),
        });
      }
      if (retryDelay) {
        retryAfter.set(key, Date.now() + retryDelay);
      }
    });
  parentJobs.set(key, job);
};
