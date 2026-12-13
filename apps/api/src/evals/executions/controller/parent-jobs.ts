import { ApiError } from '@malm/contracts';
import type { pendingControllerActionRecoveries } from './actions/ownership.ts';
import type { ControllerLoop } from './loop-state.ts';
import { runControllerPreparation } from './preparation/main.ts';
import { runControllerReport } from './report/main.ts';
import { activeAutomaticReviews, automaticReviewKey } from './reviews.ts';
import { closeExhaustedAutomaticReview, runControllerSaved } from './saved/main.ts';

const automaticReviewAttempts = 3;

type HeldParentActions = Awaited<ReturnType<typeof pendingControllerActionRecoveries>>;

/** Reserve the action's resources (saved reviewers re-sized on recovery) and log a review start. */
const reserveParentAction = (
  loop: ControllerLoop,
  { action, key }: { action: HeldParentActions[number]; key: string },
) => {
  const { parentActions } = loop;
  const reviewTrial = action.automatic_trial_id;
  parentActions.add(key);
  if (reviewTrial) {
    console.log(
      JSON.stringify({
        event: 'controller_automatic_review',
        state: 'started',
        execution_id: action.scope.execution_id,
        trial_id: reviewTrial,
        active_reviews: activeAutomaticReviews(parentActions),
      }),
    );
  }
};

/** Count an automatic review failure; close the review once it exhausts its attempts. */
const recordAutomaticReviewFailure = async (
  loop: ControllerLoop,
  {
    action,
    key,
    reviewTrial,
  }: { action: HeldParentActions[number]; key: string; reviewTrial: string },
) => {
  const { config, pool, automaticReviewFailures, report } = loop;
  const failures = (automaticReviewFailures.get(key) ?? 0) + 1;
  automaticReviewFailures.set(key, failures);
  if (failures >= automaticReviewAttempts) {
    // A re-claimed review is never eligible again, so more retries only repeat the failure.
    await closeExhaustedAutomaticReview(config, pool, action)
      .then((closed) => {
        if (closed) {
          automaticReviewFailures.delete(key);
          console.error(
            JSON.stringify({
              event: 'controller_automatic_review',
              state: 'failed',
              code: 'CONTROLLER_REVIEW_ATTEMPTS_EXHAUSTED',
              message: `The automatic review failed ${String(failures)} times and was closed as failed.`,
              execution_id: action.scope.execution_id,
              trial_id: reviewTrial,
              controller_id: action.scope.controller_id,
            }),
          );
        }
      })
      .catch((closeError: unknown) => report(closeError, action.scope, reviewTrial));
  }
};

/** Run a claimed parent action and back its key off after a failure. */
export const launchParentAction = (loop: ControllerLoop, action: HeldParentActions[number]) => {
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
  const reviewTrial = action.automatic_trial_id;
  const key = reviewTrial
    ? automaticReviewKey(action.scope.execution_id, reviewTrial)
    : 'parent:' + action.scope.execution_id;
  let retryDelay = reviewTrial ? 0 : 10000;
  reserveParentAction(loop, { action, key });
  const job = (
    action.phase === 'preparation'
      ? runControllerPreparation({ config, pool, store, action, signal: shutdown.signal })
      : action.phase === 'saved'
        ? runControllerSaved({ config, pool, store }, action, {
            signal: shutdown.signal,
            concurrency: Math.max(1, action.resources.concurrency),
          })
        : runControllerReport({ config, pool, store, action, signal: shutdown.signal })
  )
    .then(() => {
      automaticReviewFailures.delete(key);
    })
    .catch(async (error: unknown) => {
      retryDelay = 10000;
      await report(error, action.scope, reviewTrial ?? undefined);
      if (reviewTrial) {
        // Any failure counts, uncertain reviewers included: the next attempts capture and
        // rerun them offline, and an exhausted review closes failed so its execution can settle.
        await recordAutomaticReviewFailure(loop, { action, key, reviewTrial });
      } else if (error instanceof ApiError && error.code === 'REVIEW_RECOVERY_REQUIRED') {
        retryDelay = 3600000;
      }
    })
    .finally(() => {
      parentActions.delete(key);
      parentJobs.delete(key);
      if (reviewTrial) {
        console.log(
          JSON.stringify({
            event: 'controller_automatic_review',
            state: 'finished',
            execution_id: action.scope.execution_id,
            trial_id: reviewTrial,
            active_reviews: activeAutomaticReviews(parentActions),
          }),
        );
      }
      if (retryDelay) {
        retryAfter.set(key, Date.now() + retryDelay);
      }
    });
  parentJobs.set(key, job);
};
