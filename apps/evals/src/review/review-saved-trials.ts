import { relative } from 'node:path';
import type { ReviewAttempt } from '@malm/eval-contracts';
import type { selectSavedReviews } from '../grading/review/select-reviews.ts';
import { reviewConcurrency } from '../grading/review/reviewer-policy.ts';
import { prepareReviewRuntime } from '../execution/review/runtime/prepare-runtime.ts';
import type { ReviewRuntime } from '../execution/review/review-runtime.schema.ts';
import { saveReviewAttempt } from '../storage/review/review-storage.ts';
import { createDiagnosticRedactor } from '../evidence/utils/diagnostic-redactor.ts';
import type { ReviewRunOptions } from './review-run.schema.ts';
import { reviewerSecrets } from './reviewer-access.ts';
import { prepareReviewEvidence } from './prepare-review-evidence.ts';
import { createReviewAttempt } from './review-attempt.ts';
import { runTrialAttempts } from './run-trial-attempts.ts';

type Selection = Awaited<ReturnType<typeof selectSavedReviews>>;
type Reviewer = Selection['config']['agents']['trials'][number];
type Evidence = Awaited<ReturnType<typeof prepareReviewEvidence>>;

type TrialWork = Awaited<ReturnType<typeof createReviewAttempt>> & {
  review: Selection['reviews'][number];
  input: Evidence[number];
  retried: boolean;
  feedback?: string;
};

/** Shared by every worker; `recoveryError` is read at each decision point because any worker may set it. */
type ReviewBatch = {
  selection: Selection;
  options: ReviewRunOptions;
  executionOptions: ReviewBatch['options'];
  effective: number;
  redact: (value: string) => string;
  runtimeFor: (reviewer: Reviewer) => Promise<ReviewRuntime>;
  results: Array<{ path: string; attempt: ReviewAttempt }>;
  outcomes: Array<Pick<ReviewAttempt, 'trial_id' | 'expectation_id' | 'attempt_id' | 'status'>>;
  recoveryError?: { code: string; message: string };
};

const reviewSecrets = async (
  selection: Selection,
  options: ReviewBatch['options'],
  environment: NodeJS.ProcessEnv,
) => [
  ...(await reviewerSecrets(selection, environment, options.planLogin)),
  ...(options.modelCredentials ?? [])
    .map((binding) => environment[binding.credential_env])
    .filter((value): value is string => Boolean(value)),
];

const assertExpectationsRedacted = (selection: Selection, redact: (value: string) => string) => {
  for (const { expectation } of selection.reviews) {
    const submission = JSON.stringify({ expectation: expectation.text });
    if (redact(submission) !== submission) {
      throw new Error('The saved expectation contains credential material.');
    }
  }
};

const queueReviews = (selection: Selection, evidence: Evidence, effective: number) =>
  Promise.all(
    selection.reviews.map(async (review, index): Promise<TrialWork> => {
      const input = evidence[index];
      const choice = review.reviewers[0];
      if (!input || !choice) {
        throw new Error('A selected review has no evidence or reviewer.');
      }
      return {
        ...(await createReviewAttempt(selection, review, input, choice, effective)),
        review,
        input,
        retried: false,
      };
    }),
  );

const groupByTrial = (queued: TrialWork[]) => {
  const trials = new Map<string, TrialWork[]>();
  for (const work of queued) {
    const group = trials.get(work.record.trial_id) ?? [];
    group.push(work);
    trials.set(work.record.trial_id, group);
  }
  return [...trials.values()];
};

const correctiveFeedback = (message: string) =>
  `Your previous answer was rejected: ${message}${
    message.startsWith('The cited line does not exist')
      ? ' Cite only lines that exist.'
      : ' Correct the submission so it passes validation and resubmit.'
  }`;

const rejectedAttempt = (final: ReviewAttempt) =>
  final.status === 'error' && final.error.code === 'JUDGE_ATTEMPT_FAILED' ? final : undefined;

const retryAttempt = (
  batch: ReviewBatch,
  attempt: { work: TrialWork; final: ReviewAttempt; next: unknown },
) => {
  const rejected = rejectedAttempt(attempt.final);
  // Only the last configured reviewer is retried, so a retry never spends a fallback's budget.
  return rejected &&
    !attempt.next &&
    !attempt.work.retried &&
    !batch.options.signal?.aborted &&
    !batch.recoveryError
    ? rejected
    : undefined;
};

const stopsReview = (batch: ReviewBatch, final: ReviewAttempt) =>
  final.status === 'completed' ||
  final.status === 'cancelled' ||
  Boolean(batch.options.signal?.aborted) ||
  Boolean(batch.recoveryError);

/** Record a final outcome, or create the corrective retry or fallback attempt that follows it. */
const followUp = async (
  batch: ReviewBatch,
  work: TrialWork,
  final: ReviewAttempt,
): Promise<TrialWork | undefined> => {
  const { selection, effective } = batch;
  const next = work.review.reviewers[final.selection.position + 1];
  const retry = retryAttempt(batch, { work, final, next });
  if (stopsReview(batch, final) || (!retry && !next)) {
    const { trial_id, expectation_id, attempt_id, status } = final;
    batch.outcomes.push({ trial_id, expectation_id, attempt_id, status });
    return undefined;
  }
  if (retry) {
    return {
      ...(await createReviewAttempt(
        selection,
        work.review,
        work.input,
        {
          reviewer: retry.reviewer,
          source: retry.selection.source,
          reasoning_effort: retry.selection.reasoning_effort,
        },
        effective,
        retry,
        'validation',
      )),
      review: work.review,
      input: work.input,
      retried: true,
      feedback: correctiveFeedback(retry.error.message),
    };
  }
  return (
    next && {
      ...(await createReviewAttempt(selection, work.review, work.input, next, effective, final)),
      review: work.review,
      input: work.input,
      retried: work.retried,
    }
  );
};

const recoveryRecords = (
  works: TrialWork[],
  error: NonNullable<ReviewBatch['recoveryError']>,
  commit: (index: number, attempt: ReviewAttempt) => Promise<void>,
) =>
  Promise.all(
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
  );

/** Run one reviewer session and return the attempts that follow it. */
const runSession = async (batch: ReviewBatch, works: TrialWork[]) => {
  const saved = new Map<number, string>();
  const commit = async (index: number, attempt: ReviewAttempt) => {
    const work = works[index];
    if (!work) {
      throw new Error('The submitted expectation is not assigned.');
    }
    const path = await saveReviewAttempt(work.directory, attempt);
    await batch.options.onAttempt?.(attempt, path);
    saved.set(index, path);
  };
  const result = batch.recoveryError
    ? { records: await recoveryRecords(works, batch.recoveryError, commit), unsafe: true }
    : await runTrialAttempts(
        works,
        batch.selection,
        batch.executionOptions,
        batch.runtimeFor,
        batch.redact,
        commit,
      );
  if (result.unsafe) {
    batch.recoveryError = {
      code: 'JUDGE_RECOVERY_REQUIRED',
      message:
        'The batch stopped because a reviewer requires recovery. Inspect retained container and credential state.',
    };
  }
  const pending: TrialWork[] = [];
  for (const [index, final] of result.records.entries()) {
    const work = works[index];
    const path = saved.get(index);
    if (!work || !path) {
      throw new Error('The expectation result was not persisted.');
    }
    batch.results.push({ path, attempt: final });
    const follow = await followUp(batch, work, final);
    if (follow) {
      pending.push(follow);
    }
  }
  return pending;
};

const reviewTrial = async (batch: ReviewBatch, group: TrialWork[]) => {
  let pending = group;
  while (pending.length) {
    // A session never mixes reviewers; a corrective retry keeps its original reviewer position.
    const sessions = new Map<number, TrialWork[]>();
    for (const work of pending) {
      const position = work.record.selection.position;
      sessions.set(position, [...(sessions.get(position) ?? []), work]);
    }
    pending = [];
    for (const works of sessions.values()) {
      pending.push(...(await runSession(batch, works)));
    }
  }
};

const reviewStatus = (batch: ReviewBatch) =>
  batch.options.signal?.aborted ||
  (!batch.recoveryError && batch.outcomes.some((outcome) => outcome.status === 'cancelled'))
    ? 'cancelled'
    : batch.recoveryError || batch.outcomes.some((outcome) => outcome.status !== 'completed')
      ? 'error'
      : 'completed';

/** Execute selected reviews under the caller's execution ownership; never acquire a second execution lock. */
export const executeReviews = async (
  selection: Selection,
  options: ReviewRunOptions = {},
  prepared?: Evidence,
) => {
  const controller = new AbortController();
  const executionOptions: typeof options = {
    ...options,
    signal: options.signal
      ? AbortSignal.any([options.signal, controller.signal])
      : controller.signal,
    onFatal: (error) => {
      controller.abort(error);
      options.onFatal?.(error);
    },
  };
  const secrets = await reviewSecrets(selection, options, options.environment ?? process.env);
  const redact = createDiagnosticRedactor(secrets, 'structured');
  assertExpectationsRedacted(selection, redact);
  const effective = Math.min(
    new Set(selection.reviews.map((review) => review.trial.trial_id)).size,
    reviewConcurrency(
      selection.reviews.map((review) => review.reviewers),
      selection.concurrency,
    ),
  );
  const evidence =
    prepared ?? (await prepareReviewEvidence(selection, secrets, redact, options.signal));
  const runtimes = new Map<string, Promise<ReviewRuntime>>();
  const runtimeFor = (reviewer: Reviewer) => {
    let runtime = runtimes.get(reviewer.kind);
    if (!runtime) {
      runtime = options.runtime
        ? Promise.resolve(options.runtime)
        : (options.prepareRuntime ?? prepareReviewRuntime)(reviewer, executionOptions.signal);
      runtimes.set(reviewer.kind, runtime);
    }
    return runtime;
  };
  const groups = groupByTrial(await queueReviews(selection, evidence, effective));
  const batch: ReviewBatch = {
    selection,
    options,
    executionOptions,
    effective,
    redact,
    runtimeFor,
    results: [],
    outcomes: [],
  };
  let cursor = 0;
  const worker = async () => {
    while (cursor < groups.length) {
      await reviewTrial(batch, groups[cursor++] ?? []);
    }
  };
  const workers = await Promise.allSettled(Array.from({ length: effective }, worker));
  if (workers.some((worker) => worker.status === 'rejected')) {
    throw new Error(
      'A review attempt could not be persisted. Preserve the review directories and correct storage access before retrying; completed sibling records remain available.',
    );
  }
  return {
    execution_id: selection.record.execution_id,
    status: reviewStatus(batch),
    advisory: true,
    concurrency: { configured: selection.concurrency, effective },
    outcomes: batch.outcomes,
    attempts: batch.results.map(({ path, attempt }) => ({
      ...attempt,
      path: relative(selection.directory, path),
    })),
  };
};
