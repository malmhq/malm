import type { z } from 'zod';
import {
  type kubernetesStatusExecutionSchema,
  type ExecutionAttemptStatusRow,
  type ExecutionReviewState,
  type ExecutionReviewStatusRow,
} from './status.schema.ts';
import { attemptKey } from './status-attempts.ts';

type Review = ExecutionReviewStatusRow;
type ReviewState = ExecutionReviewState;
type Execution = z.infer<typeof kubernetesStatusExecutionSchema>;

const reviewState = (review: Review): ReviewState => {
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

const automaticReviewCounts = (
  reviews: Review[],
  workRequest: Execution['work_request'],
  selected: Set<string>,
) => {
  const automaticRequest = ['execute', 'rerun'].includes(workRequest.action);
  const counts: Record<ReviewState, number> & { total: number } = {
    total: 0,
    queued: 0,
    requested: 0,
    verified: 0,
    failed: 0,
    cancelled: 0,
    unknown: 0,
  };
  for (const review of reviews) {
    if (
      review.request_id !== workRequest.request_id ||
      (!review.automatic && !automaticRequest) ||
      !selected.has(attemptKey(review.trial_id, review.attempt))
    ) {
      continue;
    }
    counts[reviewState(review)] += 1;
    counts.total += 1;
  }
  return counts;
};

/** Tallies the current request's reviews for the selected attempts. */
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
    automatic_reviews: automaticReviewCounts(reviews, execution.work_request, selected),
    times: {
      reviewClaimedAt: currentReviews.map((review) => review.claimed_at),
      reviewLaunchedAt: currentReviews.map((review) => review.launch_granted_at),
      reviewCommittedAt: currentReviews.map((review) => review.grade_committed_at),
    },
  };
};
