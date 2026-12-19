import type { z } from 'zod';
import type { controllerExecutionActionSchema } from '@malm/eval-contracts';
import type { ControllerLoop } from './loop-state.ts';
import { runControllerPreparation } from './preparation/main.ts';
import { runControllerReport } from './report/main.ts';
import { isUnrecoverableControllerError } from './diagnostics.ts';
import { requeueAction } from './requeue.ts';
import { activeAutomaticReviews, automaticReviewKey } from './reviews.ts';
import { failExhaustedSavedAction, runControllerSaved } from './saved/main.ts';
import { controllerLogger } from '../../../observability/logger.ts';
import { measureControllerExecution } from './telemetry.ts';

const automaticReviewAttempts = 3;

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

/** Why a failed action is closed instead of run again, if it is. */
const closingCause = (action: ParentAction, error: unknown, failures: number) => {
  if (action.phase === 'saved' && isUnrecoverableControllerError(error)) {
    return { code: error.code, message: error.message };
  }
  return failures >= automaticReviewAttempts
    ? {
        code: 'CONTROLLER_REVIEW_ATTEMPTS_EXHAUSTED',
        message: `The automatic review failed ${String(failures)} times and was closed as failed.`,
      }
    : undefined;
};

/**
 * A failed job runs again from the start: reset it in place. An automatic review that has
 * failed too often, and a saved action whose failure a retry cannot fix (a missing plan login),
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
  const failures = reviewTrial ? (automaticReviewFailures.get(key) ?? 0) + 1 : 0;
  if (reviewTrial) {
    automaticReviewFailures.set(key, failures);
  }
  try {
    const cause = closingCause(action, error, failures);
    if (cause) {
      await failExhaustedSavedAction(pool, action);
      automaticReviewFailures.delete(key);
      controllerLogger.error({
        event: 'controller_automatic_review',
        state: 'failed',
        ...cause,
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
    report,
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
  const run = () =>
    action.phase === 'preparation'
      ? runControllerPreparation({ config, pool, store, action, signal: shutdown.signal })
      : action.phase === 'saved'
        ? runSaved()
        : runControllerReport({ config, pool, store, action, signal: shutdown.signal });
  const job = (reviewTrial ? measureControllerExecution('review', runSaved) : run())
    .then(() => {
      automaticReviewFailures.delete(key);
    })
    .catch(async (error: unknown) => {
      retryDelay = 10000;
      await report(error, action.scope, reviewTrial ?? undefined);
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
