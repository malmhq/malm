import { InvariantError } from '@malm/contracts';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ReviewAttempt } from '@malm/eval-contracts';
import {
  validateIndependentSubmission,
  verifyReviewEvidence,
} from '../grading/review/validate-review.ts';
import type {
  ReviewBackendResult,
  ReviewRuntime,
} from '../execution/review/review-runtime.schema.ts';
import type { createReviewAttempt } from './review-attempt.ts';
import type { selectSavedReviews } from '../grading/review/select-reviews.ts';
import type { ReviewExecutionOptions } from './review-run.schema.ts';

export type Selection = Awaited<ReturnType<typeof selectSavedReviews>>;
export type TrialWork = Awaited<ReturnType<typeof createReviewAttempt>> & {
  review: Selection['reviews'][number];
  feedback?: string;
};
type Admission = Awaited<ReturnType<NonNullable<ReviewExecutionOptions['admit']>>>;

/** Mutable state of one reviewer session, shared by its launch and per-expectation steps. */
export type Session = {
  works: TrialWork[];
  first: TrialWork;
  options: ReviewExecutionOptions;
  redact: (value: string) => string;
  persist: (index: number, attempt: ReviewAttempt) => Promise<void>;
  records: ReviewAttempt[];
  completed: Set<number>;
  runtime: ReviewRuntime | null;
  admission?: Admission | undefined;
  storageError?: Error | undefined;
  unsafe: boolean;
};

const attemptUsage = (session: Session, index: number, response?: ReviewBackendResult) => {
  const { works } = session;
  if (works.length === 1) {
    return response?.usage ?? {};
  }
  return index === 0
    ? { session_usage: 'session-usage.json' }
    : { shared_attempt_id: session.first.record.attempt_id };
};

const attemptBase = (record: ReviewAttempt, usage: ReviewAttempt['usage']) => ({
  ...record,
  finished_at: new Date().toISOString(),
  usage,
});
type Base = ReturnType<typeof attemptBase>;
type Item = { work: TrialWork; record: ReviewAttempt; base: Base };

const interruptedStatus = (session: Session, response?: ReviewBackendResult) => {
  if (session.options.signal?.aborted || response?.status === 'cancelled') {
    return 'cancelled';
  }
  return response?.status === 'timed_out' ? 'timed_out' : 'error';
};

const interruptedRecord = (
  session: Session,
  base: Base,
  response?: ReviewBackendResult,
): ReviewAttempt => ({
  ...base,
  status: interruptedStatus(session, response),
  error: {
    code: session.unsafe ? 'JUDGE_RECOVERY_REQUIRED' : 'JUDGE_EXECUTION_FAILED',
    message: session.redact(
      response?.error ?? 'The reviewer stopped before submitting this expectation.',
    ),
  },
});

const errorRecord = (
  session: Session,
  base: Base,
  failure: { code: string; message: string },
): ReviewAttempt => ({
  ...base,
  status: 'error',
  error: { code: failure.code, message: session.redact(failure.message) },
});

const reviewedRecord = async (
  session: Session,
  item: Item,
  output: string,
): Promise<ReviewAttempt> => {
  const { work, record, base } = item;
  const { runtime, redact } = session;
  if (!runtime) {
    throw new InvariantError('The reviewer runtime was not started.');
  }
  // Snapshot integrity failures are not the reviewer's fault and are never retried.
  let manifest: Awaited<ReturnType<typeof verifyReviewEvidence>> | undefined;
  let evidenceError: unknown;
  try {
    manifest = await verifyReviewEvidence(work.snapshot.directory, work.snapshot.sha256);
  } catch (error) {
    evidenceError = error;
  }
  if (!manifest) {
    return errorRecord(session, base, {
      code: 'JUDGE_EVIDENCE_UNVERIFIED',
      message:
        evidenceError instanceof Error
          ? evidenceError.message
          : 'The evidence could not be verified.',
    });
  }
  try {
    const review = await validateIndependentSubmission(redact(output), record.expectation_id, {
      directory: work.snapshot.directory,
      manifest,
    });
    return { ...base, runtime, status: 'completed', judgment: review };
  } catch (error) {
    return errorRecord(session, base, {
      code: 'JUDGE_ATTEMPT_FAILED',
      message: error instanceof Error ? error.message : 'The submitted review is invalid.',
    });
  }
};

const assignedItem = (session: Session, index: number, response?: ReviewBackendResult): Item => {
  const work = session.works[index];
  const record = session.records[index];
  if (!work || !record) {
    throw new InvariantError('The submitted expectation is not assigned.');
  }
  return { work, record, base: attemptBase(record, attemptUsage(session, index, response)) };
};

const persistFailure = (session: Session, error: unknown) => {
  session.storageError =
    error instanceof Error ? error : new Error('The review could not be persisted.');
  session.options.onFatal?.(session.storageError);
  return session.storageError;
};

export const finishAttempt = async (
  session: Session,
  index: number,
  result: { output: string; response?: ReviewBackendResult },
) => {
  if (session.completed.has(index)) {
    return;
  }
  const { response } = result;
  const item = assignedItem(session, index, response);
  const interrupted =
    session.options.signal?.aborted || (response && response.status !== 'completed');
  try {
    await writeFile(join(item.work.directory, 'raw-output.txt'), session.redact(result.output), {
      mode: 0o600,
    });
    const final = interrupted
      ? interruptedRecord(session, item.base, response)
      : await reviewedRecord(session, item, result.output);
    await session.persist(index, final);
    session.records[index] = final;
    session.completed.add(index);
  } catch (error) {
    throw persistFailure(session, error);
  }
};
