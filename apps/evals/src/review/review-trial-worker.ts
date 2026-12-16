import { InvariantError } from '@malm/contracts';
import type { ReviewAttempt } from '@malm/eval-contracts';
import type { selectSavedReviews } from '../grading/review/select-reviews.ts';
import type { ReviewRuntime } from '../execution/review/review-runtime.schema.ts';
import { saveReviewAttempt } from '../storage/review/review-storage.ts';
import type { ReviewExecutionOptions } from './review-run.schema.ts';
import type { prepareReviewEvidence } from './prepare-review-evidence.ts';
import { createReviewAttempt } from './review-attempt.ts';
import { runTrialAttempts } from './run-trial-attempts.ts';

type Selection = Awaited<ReturnType<typeof selectSavedReviews>>;

export type TrialWork = Awaited<ReturnType<typeof createReviewAttempt>> & {
  review: Selection['reviews'][number];
  input: Awaited<ReturnType<typeof prepareReviewEvidence>>[number];
  retried: boolean;
  feedback?: string;
};

type RecoveryError = { code: string; message: string };

/** Shared mutable state of one executeReviews call; its workers drain `groups` through `cursor`. */
export type ReviewLoop = {
  selection: Selection;
  options: ReviewExecutionOptions;
  executionOptions: ReviewExecutionOptions;
  effective: number;
  redact: (value: string) => string;
  runtimeFor: (reviewer: Selection['config']['agents']['trials'][number]) => Promise<ReviewRuntime>;
  groups: TrialWork[][];
  cursor: number;
  recoveryError: RecoveryError | undefined;
  results: Array<{ path: string; attempt: ReviewAttempt }>;
  outcomes: Array<{
    trial_id: string;
    expectation_id: string;
    attempt_id: string;
    status: ReviewAttempt['status'];
  }>;
};

const correctiveFeedback = (message: string) =>
  `Your previous answer was rejected: ${message}${
    message.startsWith('The cited line does not exist')
      ? ' Cite only lines that exist.'
      : ' Correct the submission so it passes validation and resubmit.'
  }`;

// A session never mixes reviewers; a corrective retry keeps its original reviewer position.
const sessionsByPosition = (batch: TrialWork[]) => {
  const sessions = new Map<number, TrialWork[]>();
  for (const work of batch) {
    const position = work.record.selection.position;
    sessions.set(position, [...(sessions.get(position) ?? []), work]);
  }
  return [...sessions.values()];
};

const failRecovered = async (
  works: TrialWork[],
  error: RecoveryError,
  commit: (index: number, attempt: ReviewAttempt) => Promise<void>,
) => ({
  records: await Promise.all(
    works.map(async (work, index): Promise<ReviewAttempt> => {
      const attempt: ReviewAttempt = {
        ...work.record,
        status: 'error',
        finished_at: new Date().toISOString(),
        error,
      };
      await commit(index, attempt);
      return attempt;
    }),
  ),
  unsafe: true,
});

const rejectedAttempt = (final: ReviewAttempt) =>
  final.status === 'error' && final.error.code === 'JUDGE_ATTEMPT_FAILED' ? final : undefined;

const retryable = (
  loop: ReviewLoop,
  work: TrialWork,
  {
    final,
    next,
  }: { final: ReviewAttempt; next: TrialWork['review']['reviewers'][number] | undefined },
) => {
  const rejected = rejectedAttempt(final);
  // Only the last configured reviewer is retried, so a retry never spends a fallback's budget.
  return rejected && !next && !work.retried && !loop.options.signal?.aborted && !loop.recoveryError
    ? rejected
    : undefined;
};

const isTerminal = (loop: ReviewLoop, final: ReviewAttempt, hasFollowUp: boolean) =>
  final.status === 'completed' ||
  final.status === 'cancelled' ||
  loop.options.signal?.aborted ||
  loop.recoveryError ||
  !hasFollowUp;

const settleRecord = async (
  loop: ReviewLoop,
  work: TrialWork,
  { path, final, pending }: { path: string; final: ReviewAttempt; pending: TrialWork[] },
) => {
  loop.results.push({ path, attempt: final });
  const next = work.review.reviewers[final.selection.position + 1];
  const retry = retryable(loop, work, { final, next });
  if (isTerminal(loop, final, Boolean(retry ?? next))) {
    loop.outcomes.push({
      trial_id: final.trial_id,
      expectation_id: final.expectation_id,
      attempt_id: final.attempt_id,
      status: final.status,
    });
    return;
  }
  const { selection, effective } = loop;
  const { review, input } = work;
  if (retry) {
    pending.push({
      ...(await createReviewAttempt({
        selection,
        review,
        evidence: input,
        choice: {
          reviewer: retry.reviewer,
          source: retry.selection.source,
          reasoning_effort: retry.selection.reasoning_effort,
        },
        effective,
        previous: retry,
        retry: 'validation',
      })),
      review,
      input,
      retried: true,
      feedback: correctiveFeedback(retry.error.message),
    });
  } else if (next) {
    pending.push({
      ...(await createReviewAttempt({
        selection,
        review,
        evidence: input,
        choice: next,
        effective,
        previous: final,
      })),
      review,
      input,
      retried: work.retried,
    });
  }
};

const runSession = async (loop: ReviewLoop, works: TrialWork[], pending: TrialWork[]) => {
  const saved = new Map<number, string>();
  const commit = async (index: number, attempt: ReviewAttempt) => {
    const work = works[index];
    if (!work) {
      throw new InvariantError('The submitted expectation is not assigned.');
    }
    const path = await saveReviewAttempt(work.directory, attempt);
    await loop.options.onAttempt?.(attempt, path);
    saved.set(index, path);
  };
  const result = loop.recoveryError
    ? await failRecovered(works, loop.recoveryError, commit)
    : await runTrialAttempts({
        works,
        selection: loop.selection,
        options: loop.executionOptions,
        prepareRuntime: loop.runtimeFor,
        redact: loop.redact,
        persist: commit,
      });
  if (result.unsafe) {
    loop.recoveryError = {
      code: 'JUDGE_RECOVERY_REQUIRED',
      message:
        'The batch stopped because a reviewer requires recovery. Inspect retained container and credential state.',
    };
  }
  for (const [index, final] of result.records.entries()) {
    const work = works[index];
    const path = saved.get(index);
    if (!work || !path) {
      throw new InvariantError('The expectation result was not persisted.');
    }
    await settleRecord(loop, work, { path, final, pending });
  }
};

export const runReviewWorker = async (loop: ReviewLoop) => {
  while (loop.cursor < loop.groups.length) {
    let pending: TrialWork[] = loop.groups[loop.cursor++] ?? [];
    while (pending.length) {
      const batch = pending;
      pending = [];
      for (const works of sessionsByPosition(batch)) {
        await runSession(loop, works, pending);
      }
    }
  }
};
