import type { z } from 'zod';
import {
  executionReviewerReleaseSchema,
  type kubernetesStatusExecutionSchema,
  type ExecutionAttemptStatusRow,
  type ExecutionReviewState,
  type ExecutionReviewStatusRow,
} from './status.schema.ts';
import { attemptKey, proves } from './status-attempts.ts';
import { releaseProves } from '../controller/sandbox/identity.ts';

type Review = ExecutionReviewStatusRow;
type ReviewState = ExecutionReviewState;
type Execution = z.infer<typeof kubernetesStatusExecutionSchema>;
type ReviewerRelease = z.infer<typeof executionReviewerReleaseSchema>;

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

type ReviewReleaseState = 'verified' | 'pending' | 'not_started';

/** A launched reviewer needs its verified output's acknowledgement; a never-launched one none. */
const releaseAcknowledgement = (review: Review, reviewer: ReviewerRelease) => {
  if (reviewer.launch_requested !== true) {
    return null;
  }
  return review.state === 'verified' ? review.checkpoint_sha256 : undefined;
};

const reviewReleaseState = (review: Review): ReviewReleaseState => {
  const parsed = executionReviewerReleaseSchema.safeParse(review.reviewer);
  if (!parsed.success || parsed.data.placement_requested !== true) {
    return 'not_started';
  }
  const { release_proof: proof, identity } = parsed.data;
  const acknowledgement = releaseAcknowledgement(review, parsed.data);
  if (!proof || acknowledgement === undefined) {
    return 'pending';
  }
  return proves(() => releaseProves(proof, identity ?? null, acknowledgement))
    ? 'verified'
    : 'pending';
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
  const review_release = { verified: 0, pending: 0, not_started: 0 };
  for (const review of currentReviews) {
    review_release[reviewReleaseState(review)] += 1;
  }
  return {
    review_release,
    automatic_reviews: automaticReviewCounts(reviews, execution.work_request, selected),
    times: {
      reviewClaimedAt: currentReviews.map((review) => review.claimed_at),
      reviewLaunchedAt: currentReviews.map((review) => review.launch_granted_at),
      reviewCommittedAt: currentReviews.map((review) => review.grade_committed_at),
    },
  };
};
