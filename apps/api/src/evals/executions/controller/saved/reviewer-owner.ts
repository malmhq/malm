import type { Database } from '../../../../database/connection.ts';
import {
  pinControllerReviewer,
  requestControllerReviewerPlacement,
  recordControllerReviewerSandbox,
  releaseControllerReviewer,
  markControllerReviewerUncertain,
} from '../actions/reviewer.ts';
import { readControllerSavedWork } from '../actions/saved.ts';
import type { ReviewerOwner } from '../reviewers/owner.ts';

export const savedReviewerOwner = (pool: Database): ReviewerOwner => ({
  pin: (scope, trial, value) => pinControllerReviewer(pool, { scope, trial }, value),
  requestPlacement: (scope, trial) => requestControllerReviewerPlacement(pool, scope, trial),
  recordSandbox: (scope, trial, sandbox) =>
    recordControllerReviewerSandbox(pool, { scope, trial }, sandbox),
  release: (scope, trial, release) => releaseControllerReviewer(pool, { scope, trial }, release),
  uncertain: (scope, trial) => markControllerReviewerUncertain(pool, scope, trial),
  read: async (scope, trial) =>
    (await readControllerSavedWork(pool, scope, trial)).trials.find(
      (item) => item.trial_id === trial,
    ),
});
