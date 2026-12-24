import type { z } from 'zod';
import {
  type statusDetailExecutionSchema,
  type ExecutionAttemptStatusRow,
  type ExecutionReviewState,
  type ExecutionReviewStatusRow,
} from './status.schema.ts';
import { attemptKey } from './status-attempts.ts';

type Review = ExecutionReviewStatusRow;
type ReviewState = ExecutionReviewState;
type Execution = z.infer<typeof statusDetailExecutionSchema>;

const reviewState = (review: Review): ReviewState => {
  // The grade is saved and keeps its cause, but no reviewer verdict stands behind it.
  if (review.state === 'verified' && review.review_errored) {
    return 'failed';
  }
  if (review.state === 'verified' || review.state === 'failed' || review.state === 'cancelled') {
    return review.state;
  }
  if (review.action_state === 'claimed') {
    return 'requested';
  }
  if (review.action_state === 'unknown') {
    return 'unknown';
  }
  return review.state;
};

/** Counts each selected attempt's latest review, whoever started it. */
const latestReviewCounts = (reviews: Review[], selected: Set<string>) => {
  // Rows arrive oldest request first, so a later review replaces an earlier one.
  const latest = new Map(
    reviews
      .filter((review) => review.is_review)
      .map((review) => [attemptKey(review.trial_id, review.attempt), review]),
  );
  const counts: Record<ReviewState, number> & { total: number } = {
    total: 0,
    queued: 0,
    requested: 0,
    verified: 0,
    failed: 0,
    cancelled: 0,
    unknown: 0,
  };
  for (const [key, review] of latest) {
    if (selected.has(key)) {
      counts[reviewState(review)] += 1;
      counts.total += 1;
    }
  }
  return counts;
};

/** Tallies the selected attempts' reviews; the times are the current request's. */
export const countReviews = (input: {
  execution: Execution;
  attempts: ExecutionAttemptStatusRow[];
  reviews: Review[];
}) => {
  const { execution, attempts, reviews } = input;
  const selected = new Set(
    attempts.map((attempt) => attemptKey(attempt.trial_id, attempt.attempt)),
  );
  const currentReviews = reviews.filter(
    (review) =>
      review.request_id === execution.work_request.request_id &&
      selected.has(attemptKey(review.trial_id, review.attempt)),
  );
  return {
    automatic_reviews: latestReviewCounts(reviews, selected),
    times: {
      reviewClaimedAt: currentReviews.map((review) => review.claimed_at),
      reviewLaunchedAt: currentReviews.map((review) => review.launch_granted_at),
      reviewCommittedAt: currentReviews.map((review) => review.grade_committed_at),
    },
  };
};
