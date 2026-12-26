import { EvaluationError } from '../execution/errors.ts';
import { reviewErrors } from './errors.ts';
import { InvariantError } from '@malm/contracts';
import { relative } from 'node:path';
import type { selectSavedReviews } from '../grading/review/select-reviews.ts';
import { reviewConcurrency } from '../grading/review/reviewer-policy.ts';
import { prepareReviewRuntime } from '../execution/review/runtime/prepare-runtime.ts';
import type { ReviewRuntime } from '../execution/review/review-runtime.schema.ts';
import { createDiagnosticRedactor } from '../evidence/utils/diagnostic-redactor.ts';
import type { ReviewExecutionOptions } from './review-run.schema.ts';
import { reviewerSecrets } from './reviewer-access.ts';
import { prepareReviewEvidence } from './prepare-review-evidence.ts';
import { createReviewAttempt } from './review-attempt.ts';
import { runReviewWorker, type ReviewLoop, type TrialWork } from './review-trial-worker.ts';

type Selection = Awaited<ReturnType<typeof selectSavedReviews>>;

const abortableOptions = (options: ReviewExecutionOptions): ReviewExecutionOptions => {
  const controller = new AbortController();
  return {
    ...options,
    signal: options.signal
      ? AbortSignal.any([options.signal, controller.signal])
      : controller.signal,
    onFatal: (error) => {
      controller.abort(error);
      options.onFatal?.(error);
    },
  };
};

const collectSecrets = async (
  selection: Selection,
  options: ReviewExecutionOptions,
  environment: NodeJS.ProcessEnv,
) => [
  ...(await reviewerSecrets(selection, environment, options.planLogin)),
  ...(options.modelCredentials ?? [])
    .map((binding) => environment[binding.credential_env])
    .filter((value): value is string => Boolean(value)),
];

const effectiveConcurrency = (selection: Selection) =>
  Math.min(
    new Set(selection.reviews.map((review) => review.trial.trial_id)).size,
    reviewConcurrency(
      selection.reviews.map((review) => review.reviewers),
      selection.concurrency,
    ),
  );

const runtimeLookup = (
  options: ReviewExecutionOptions,
  executionOptions: ReviewExecutionOptions,
): ReviewLoop['runtimeFor'] => {
  const runtimes = new Map<string, Promise<ReviewRuntime>>();
  return (reviewer) => {
    let runtime = runtimes.get(reviewer.harness);
    if (!runtime) {
      runtime = options.runtime
        ? Promise.resolve(options.runtime)
        : (options.prepareRuntime ?? prepareReviewRuntime)(reviewer, executionOptions.signal);
      runtimes.set(reviewer.harness, runtime);
    }
    return runtime;
  };
};

const queueReviews = (
  selection: Selection,
  evidence: Awaited<ReturnType<typeof prepareReviewEvidence>>,
  effective: number,
): Promise<TrialWork[]> =>
  Promise.all(
    selection.reviews.map(async (review, index) => {
      const input = evidence[index];
      const choice = review.reviewers[0];
      if (!input || !choice) {
        throw new InvariantError('A selected review has no evidence or reviewer.');
      }
      return {
        ...(await createReviewAttempt({ selection, review, evidence: input, choice, effective })),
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

const overallStatus = (loop: ReviewLoop) => {
  const { options, recoveryError, outcomes } = loop;
  if (
    options.signal?.aborted ||
    (!recoveryError && outcomes.some((outcome) => outcome.status === 'cancelled'))
  ) {
    return 'cancelled';
  }
  return recoveryError || outcomes.some((outcome) => outcome.status !== 'completed')
    ? 'error'
    : 'completed';
};

/** Execute selected reviews under the caller's execution ownership; never acquire a second execution lock. */
export const executeReviews = async (
  selection: Selection,
  options: ReviewExecutionOptions = {},
  prepared?: Awaited<ReturnType<typeof prepareReviewEvidence>>,
) => {
  const executionOptions = abortableOptions(options);
  const environment = options.environment ?? process.env;
  const secrets = await collectSecrets(selection, options, environment);
  const redact = createDiagnosticRedactor(secrets, 'structured');
  for (const { expectation } of selection.reviews) {
    const submission = JSON.stringify({ expectation: expectation.text });
    if (redact(submission) !== submission) {
      throw new EvaluationError(reviewErrors.savedExpectationHoldsCredentials());
    }
  }
  const effective = effectiveConcurrency(selection);
  const evidence =
    prepared ??
    (await prepareReviewEvidence({ selection, secrets, redact, signal: options.signal }));
  const loop: ReviewLoop = {
    selection,
    options,
    executionOptions,
    effective,
    redact,
    runtimeFor: runtimeLookup(options, executionOptions),
    groups: groupByTrial(await queueReviews(selection, evidence, effective)),
    cursor: 0,
    recoveryError: undefined,
    results: [],
    outcomes: [],
  };
  const workers = await Promise.allSettled(
    Array.from({ length: effective }, () => runReviewWorker(loop)),
  );
  if (workers.some((worker) => worker.status === 'rejected')) {
    throw new EvaluationError(reviewErrors.reviewAttemptNotPersisted());
  }
  return {
    execution_id: selection.record.execution_id,
    status: overallStatus(loop),
    advisory: true,
    concurrency: { configured: selection.concurrency, effective },
    outcomes: loop.outcomes,
    attempts: loop.results.map(({ path, attempt }) => ({
      ...attempt,
      path: relative(selection.directory, path),
    })),
  };
};
