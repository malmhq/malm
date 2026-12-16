import { EvaluationError } from '../execution/errors.ts';
import { reviewErrors } from './errors.ts';
import { InvariantError } from '@malm/contracts';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReviewAttempt } from '@malm/eval-contracts';
import { evidenceDigest } from '../evidence/review/package-evidence.ts';
import {
  renderCorrectiveReviewPrompt,
  renderTrialReviewPrompt,
} from '../grading/review/render-prompt.ts';
import { executeReview } from '../execution/review/execute-review.ts';
import type {
  ReviewBackendResult,
  ReviewRuntime,
} from '../execution/review/review-runtime.schema.ts';
import { evaluationRuntimeFile } from '../runtime-file.ts';
import { saveReviewAttempt } from '../storage/review/review-storage.ts';
import { resolveReviewerCredential } from './reviewer-access.ts';
import {
  finishAttempt,
  type Selection,
  type Session,
  type TrialWork,
} from './finish-trial-attempt.ts';
import type { ReviewExecutionOptions } from './review-run.schema.ts';

const reviewerCredential = (
  session: Session,
  context: { first: TrialWork; selection: Selection },
) => {
  const { options } = session;
  const { first, selection } = context;
  const binding = options.modelCredentials?.find(
    (candidate) =>
      candidate.trial_id === first.record.trial_id &&
      candidate.attempt === first.review.trial.attempt,
  );
  const environment = options.environment ?? process.env;
  const credential = binding
    ? environment[binding.credential_env]
    : resolveReviewerCredential(selection.config, first.record.reviewer, environment);
  if (options.modelCredentials && !binding) {
    throw new InvariantError('The reviewer has no assigned forwarding binding.');
  }
  if (!credential) {
    throw new EvaluationError(reviewErrors.reviewerCredentialUnavailable());
  }
  return { binding, credential };
};

const reviewPrompt = async (works: TrialWork[], first: TrialWork) => {
  if (works.length === 1) {
    return first.feedback
      ? renderCorrectiveReviewPrompt(first.prompt, first.feedback)
      : first.prompt;
  }
  return renderTrialReviewPrompt(
    await readFile(evaluationRuntimeFile('grading/review/review-skill.md'), 'utf8'),
    works.map((work) => ({
      id: work.record.expectation_id,
      text: work.record.expectation,
      ...(work.feedback ? { feedback: work.feedback } : {}),
    })),
  );
};

const markStarted = async (session: Session, prompt: string, runtime: ReviewRuntime) => {
  const startedAt = new Date().toISOString();
  for (const [index, work] of session.works.entries()) {
    const started = {
      ...work.record,
      runtime,
      prompt_sha256: evidenceDigest(prompt),
      started_at: startedAt,
      status: 'running' as const,
    };
    session.records[index] = started;
    await writeFile(join(work.directory, 'prompt.md'), prompt, { mode: 0o600 });
    await saveReviewAttempt(work.directory, started);
    await session.options.onStarted?.(started);
  }
};

const submissionShape = (session: Session, first: TrialWork) => {
  const { works } = session;
  if (works.length === 1) {
    return { schema: first.schema };
  }
  return {
    schema: {
      type: 'object' as const,
      properties: { submitted: { type: 'integer' as const, const: works.length } },
      required: ['submitted'],
      additionalProperties: false,
    },
    submissions: {
      count: works.length,
      schema: first.schema,
      onSubmission: (index: number, output: string) => finishAttempt(session, index, { output }),
    },
  };
};

const executionRequest = (
  session: Session,
  first: TrialWork,
  launch: {
    runtime: ReviewRuntime;
    credential: string;
    binding?: { base_url: string } | undefined;
    prompt: string;
  },
) => {
  const { options } = session;
  const { binding } = launch;
  return {
    executionId: first.record.execution_id,
    runtime: launch.runtime,
    reviewer: first.record.reviewer,
    credential: launch.credential,
    ...(binding && !options.planLogin ? { forwardedModel: { base_url: binding.base_url } } : {}),
    ...(options.planLogin ? { planLogin: options.planLogin } : {}),
    snapshot: first.snapshot.directory,
    prompt: launch.prompt,
    reasoningEffort: first.record.selection.reasoning_effort,
    ...submissionShape(session, first),
    ...(options.signal ? { signal: options.signal } : {}),
  };
};

const acceptResponse = async (session: Session, response: ReviewBackendResult) => {
  session.unsafe = response.retryable === false;
  if (session.unsafe) {
    session.options.onFatal?.(
      new Error(
        `Reviewer recovery is required before retrying.${response.error ? ` ${session.redact(response.error)}` : ''}`,
      ),
    );
  }
  if (session.works.length === 1 && response.status === 'completed' && !session.unsafe) {
    await finishAttempt(session, 0, { output: response.output, response });
  }
};

const launchReviewer = async (
  session: Session,
  first: TrialWork,
  context: {
    selection: Selection;
    prepareRuntime: (reviewer: TrialWork['record']['reviewer']) => Promise<ReviewRuntime>;
  },
) => {
  const { options, works } = session;
  options.signal?.throwIfAborted();
  const { binding, credential } = reviewerCredential(session, {
    first,
    selection: context.selection,
  });
  const runtime = await context.prepareRuntime(first.record.reviewer);
  session.runtime = runtime;
  session.admission = await options.admit?.(first.record.reviewer, options.signal);
  options.signal?.throwIfAborted();
  const prompt = await reviewPrompt(works, first);
  await markStarted(session, prompt, runtime);
  const response = await (options.execute ?? executeReview)(
    executionRequest(session, first, { runtime, credential, binding, prompt }),
  );
  await acceptResponse(session, response);
  return response;
};

const runReviewer = async (
  session: Session,
  first: TrialWork,
  context: Parameters<typeof launchReviewer>[2],
): Promise<ReviewBackendResult> => {
  try {
    return await launchReviewer(session, first, context);
  } catch (error) {
    if (session.storageError) {
      throw session.storageError;
    }
    return {
      status: session.options.signal?.aborted ? 'cancelled' : 'error',
      output: '',
      usage: {},
      logs: [],
      error: session.redact(error instanceof Error ? error.message : 'The trial reviewer failed.'),
    };
  } finally {
    await session.admission?.release();
  }
};

const writeSessionUsage = async (first: TrialWork, response: ReviewBackendResult) => {
  const path = join(first.directory, 'session-usage.json');
  await writeFile(`${path}.pending`, JSON.stringify(response.usage, null, 2) + '\n', {
    mode: 0o600,
    flag: 'wx',
  });
  await rename(`${path}.pending`, path);
};

const writeReviewerLogs = async (
  session: Session,
  first: TrialWork,
  response: ReviewBackendResult,
) => {
  for (const [index, work] of session.works.entries()) {
    await writeFile(
      join(work.directory, 'reviewer.log'),
      index === 0
        ? session.redact(response.logs.join('\n'))
        : `Shared trial reviewer log: attempt ${first.record.attempt_id}\n`,
      { mode: 0o600 },
    );
  }
};

/** Commit expectation results while the independent trial session is still running. */
export const runTrialAttempts = async (input: {
  works: TrialWork[];
  selection: Selection;
  options: ReviewExecutionOptions;
  prepareRuntime: (reviewer: TrialWork['record']['reviewer']) => Promise<ReviewRuntime>;
  redact: (value: string) => string;
  persist: (index: number, attempt: ReviewAttempt) => Promise<void>;
}) => {
  const { works, selection, options, prepareRuntime, redact, persist } = input;
  const first = works[0];
  if (!first) {
    throw new InvariantError('A trial reviewer needs at least one expectation.');
  }
  const session: Session = {
    works,
    first,
    options,
    redact,
    persist,
    records: works.map((work) => work.record),
    completed: new Set<number>(),
    runtime: null,
    unsafe: false,
  };
  const response = await runReviewer(session, first, { selection, prepareRuntime });
  if (session.storageError) {
    throw session.storageError;
  }
  if (works.length > 1) {
    await writeSessionUsage(first, response);
  }
  for (const [index] of works.entries()) {
    if (!session.completed.has(index)) {
      await finishAttempt(session, index, {
        output: '',
        response: {
          ...response,
          status: response.status === 'completed' ? 'error' : response.status,
          error: response.error ?? 'The trial reviewer did not submit this expectation.',
        },
      });
    }
  }
  await writeReviewerLogs(session, first, response);
  return { records: session.records, unsafe: session.unsafe };
};
