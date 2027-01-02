import { controllerPreparationResources } from '@malm/eval-contracts';
import {
  claimAutomaticReviewCandidate,
  pendingAutomaticReviews,
  reviewPageSize,
} from './actions/automatic-judge.ts';
import { pendingControllerPreparations } from './actions/ownership.ts';
import { claimControllerPreparation } from './actions/preparation.ts';
import {
  claimControllerReport,
  claimUnownedControllerReport,
  pendingControllerReports,
} from './actions/report.ts';
import { claimControllerSavedAction, pendingControllerSavedActions } from './actions/saved.ts';
import type { ControllerLoop } from './loop-state.ts';
import { jobWaits } from './requeue-pass.ts';
import { automaticReviewExclusions, automaticReviewKey } from './reviews.ts';

/** The automatic review candidates this controller may claim now. */
const automaticReviewCandidates = async (loop: ControllerLoop) => {
  const { config, pool, parentJobs, retryAfter, waitingJobs } = loop;
  const { executions: excludedExecutions, reviews: excludedReviews } = automaticReviewExclusions([
    ...parentJobs.keys(),
    ...retryAfter.keys(),
    // A replaced run ends in the background, which would erase the record of a review started meanwhile.
    ...[...waitingJobs.keys()].map((key) => key.replace(/^replaced:/u, 'parent:')),
  ]);
  return pendingAutomaticReviews(pool, config.CONTROLLER_ID, {
    executions: [...excludedExecutions, ...loop.reviewsPassedOver],
    reviews: excludedReviews,
  });
};

const claimAutomaticReview = async (loop: ControllerLoop) => {
  const { config, pool, retryAfter, report } = loop;
  const { listed, reviews } = await automaticReviewCandidates(loop);
  let parent;
  for (const candidate of reviews) {
    const { trial_id: trial, ...scope } = candidate;
    try {
      parent =
        (await claimAutomaticReviewCandidate(
          pool,
          { scope, trial },
          { artifact: config.CONTROLLER_RUNTIME_SHA256 },
        )) ?? undefined;
      if (parent) {
        break;
      }
    } catch (error) {
      // Set aside for a while, so the execution's next review is tried.
      retryAfter.set(automaticReviewKey(scope.execution_id, trial), Date.now() + 10000);
      await report(error, scope);
    }
  }
  // A full page with nothing to claim: look past it next pass, so held executions cannot hide others.
  loop.reviewsPassedOver =
    !parent && listed.length === reviewPageSize ? [...loop.reviewsPassedOver, ...listed] : [];
  return parent;
};

const claimPendingReport = async (loop: ControllerLoop) => {
  const { config, pool, parentJobs, retryAfter, report } = loop;
  let parent;
  for (const pending of await pendingControllerReports(pool, config.CONTROLLER_ID)) {
    const key = 'parent:' + pending.execution_id;
    if (parentJobs.has(key) || retryAfter.has(key) || jobWaits(loop, key, pending.execution_id)) {
      continue;
    }
    try {
      parent =
        (await claimUnownedControllerReport(pool, pending, config.CONTROLLER_RUNTIME_SHA256)) ??
        (await claimControllerReport(pool, pending, config.CONTROLLER_RUNTIME_SHA256));
      break;
    } catch (error) {
      retryAfter.set(key, Date.now() + 10000);
      await report(error);
    }
  }
  return parent;
};

const claimSavedAction = async (loop: ControllerLoop) => {
  const { config, pool, parentJobs, retryAfter } = loop;
  let parent;
  for (const candidate of await pendingControllerSavedActions(pool, config.CONTROLLER_ID)) {
    const { resources, ...pending } = candidate;
    const key = 'parent:' + pending.execution_id;
    if (parentJobs.has(key) || retryAfter.has(key) || jobWaits(loop, key, pending.execution_id)) {
      continue;
    }
    const claimed = await claimControllerSavedAction(pool, pending, {
      artifact: config.CONTROLLER_RUNTIME_SHA256,
      concurrency: resources.concurrency,
    });
    if (claimed) {
      parent = claimed;
      break;
    }
  }
  return parent;
};

const claimPendingPreparation = async (loop: ControllerLoop) => {
  const { config, pool, parentJobs } = loop;
  let parent;
  for (const pending of await pendingControllerPreparations(pool, config.CONTROLLER_ID)) {
    const key = 'parent:' + pending.execution_id;
    if (parentJobs.has(key) || jobWaits(loop, key, pending.execution_id)) {
      continue;
    }
    const claimed = await claimControllerPreparation(pool, pending, {
      artifact: config.CONTROLLER_RUNTIME_SHA256,
      resources: controllerPreparationResources,
    });
    if (claimed) {
      parent = claimed;
      break;
    }
  }
  return parent;
};

/** Claim new parent work in priority order: automatic review, report, saved, preparation. */
export const claimNewParentAction = async (loop: ControllerLoop) => {
  let parent = await claimAutomaticReview(loop);
  if (!parent) {
    parent = await claimPendingReport(loop);
  }
  if (!parent) {
    parent = await claimSavedAction(loop);
  }
  if (!parent) {
    parent = await claimPendingPreparation(loop);
  }
  return parent;
};
