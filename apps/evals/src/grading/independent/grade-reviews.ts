import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import type { z } from 'zod';
import { readFile } from 'node:fs/promises';
import { parseJson } from '@malm/contracts';
import {
  reviewAttemptSchema,
  type Grade,
  type EvalExecutionRecord,
  type TrialRecord,
  type ReviewEvidenceManifest,
} from '@malm/eval-contracts';
import type { readAutomaticReviewState } from '../../storage/review/read-automatic-state.ts';
import { resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import { evidenceDigest } from '../../evidence/review/package-evidence.ts';
import { validateReviewAgainstManifest } from '../review/validate-review.ts';

export type ReviewState = Extract<
  Awaited<ReturnType<typeof readAutomaticReviewState>>,
  { status: 'available' }
>['data'];
export type Scenario = EvalExecutionRecord['config']['scenarios'][number];
export type Expectation = NonNullable<Scenario['expectations']>[number];
export type GradeBasis = NonNullable<Grade['basis']>;

export type GradingContext = {
  directory: string;
  run: EvalExecutionRecord;
  trial: TrialRecord;
  scenario: Scenario;
  state: ReviewState | null;
  terminal: boolean;
  limitations: string[];
};

/** Frozen deterministic checks plus the verified snapshot they were sealed against. */
export type FrozenEvidence = {
  checks: Grade['checks'];
  reference: NonNullable<GradeBasis['checks']>;
  snapshot: NonNullable<GradeBasis['evidence']>;
  taskOutcome: GradeBasis['task_outcome'];
  manifest: ReviewEvidenceManifest;
};

type Review = Grade['reviews'][number];
type SelectedReview = { path: string; attempt_id: string | null };

const reviewBase = (expectation: Expectation) => ({
  expectation_id: expectation.id,
  expectation: expectation.text,
  supporting_interaction: null,
  evidence: [],
  attribution: 'independent_judge' as const,
});

const attemptBelongsToTrial = (
  context: GradingContext,
  attempt: z.infer<typeof reviewAttemptSchema>,
  selected: SelectedReview,
): boolean =>
  attempt.attempt_id === selected.attempt_id &&
  attempt.execution_id === context.run.execution_id &&
  attempt.trial_id === context.trial.trial_id &&
  attempt.task_execution_id === context.trial.harbor_trial_id;

const attemptMatchesExpectation = (
  attempt: z.infer<typeof reviewAttemptSchema>,
  expectation: Expectation,
  snapshotSha256: string,
): boolean =>
  attempt.expectation_id === expectation.id &&
  attempt.expectation === expectation.text &&
  attempt.expectation_sha256 === evidenceDigest(expectation.text) &&
  attempt.evidence_sha256 === snapshotSha256;

const readAttempt = async (directory: string, path: string) => {
  const bytes = await readFile(await resolveEvidencePath(directory, path));
  return { bytes, attempt: reviewAttemptSchema.parse(parseJson(bytes.toString('utf8'))) };
};

const gradeSelectedReview = async (
  context: GradingContext,
  selected: SelectedReview,
  checked: { expectation: Expectation; frozen: FrozenEvidence },
): Promise<Review> => {
  const { expectation, frozen } = checked;
  const { bytes, attempt } = await readAttempt(context.directory, selected.path);
  if (
    attempt.status !== 'completed' ||
    !attemptBelongsToTrial(context, attempt, selected) ||
    !attemptMatchesExpectation(attempt, expectation, frozen.snapshot.sha256)
  ) {
    throw new EvaluationError(gradingErrors.selectedReviewOtherInputs());
  }
  const validated = await validateReviewAgainstManifest(
    JSON.stringify(attempt.judgment),
    expectation.id,
    {
      directory: await resolveEvidencePath(context.directory, frozen.snapshot.path),
      manifest: frozen.manifest,
    },
  );
  context.limitations.push(...validated.limitations);
  return {
    ...reviewBase(expectation),
    grade: validated.grade,
    explanation: validated.explanation,
    judgment: {
      path: selected.path,
      sha256: evidenceDigest(bytes),
      judgment_id: attempt.judgment_id,
      attempt_id: attempt.attempt_id,
    },
  };
};

const reviewIsFinal = (context: GradingContext, status: string | undefined): boolean =>
  context.terminal ||
  (status !== undefined && ['completed', 'error', 'timed_out', 'cancelled'].includes(status));

/** The attempt's saved error, already redacted when it was written. */
const failureCause = async (
  context: GradingContext,
  expectation: Expectation,
  selected: ReviewState['reviews'][number] | undefined,
) => {
  if (!selected?.path) {
    return undefined;
  }
  try {
    const { attempt } = await readAttempt(context.directory, selected.path);
    return 'error' in attempt &&
      attempt.expectation_id === expectation.id &&
      attemptBelongsToTrial(context, attempt, {
        path: selected.path,
        attempt_id: selected.attempt_id,
      })
      ? attempt.error.message
      : undefined;
  } catch {
    return undefined;
  }
};

const unresolvedReview = async (
  context: GradingContext,
  expectation: Expectation,
  selected: ReviewState['reviews'][number] | undefined,
): Promise<Review> => {
  const status = selected?.status;
  const error = reviewIsFinal(context, status);
  const cause = error ? await failureCause(context, expectation, selected) : undefined;
  return {
    ...reviewBase(expectation),
    grade: error ? 'error' : 'pending',
    judgment: null,
    explanation: error
      ? `No valid independent review is available for this execution. Self-review was not substituted.${cause ? ` Cause: ${cause}` : ''}`
      : 'The independent review has not completed.',
  };
};

export const gradeExpectation = async (
  context: GradingContext,
  expectation: Expectation,
  frozen: FrozenEvidence | undefined,
): Promise<Review> => {
  const selected = context.state?.reviews.find((entry) => entry.expectation_id === expectation.id);
  if (selected?.status === 'completed' && selected.path && frozen) {
    try {
      return await gradeSelectedReview(
        context,
        { path: selected.path, attempt_id: selected.attempt_id },
        { expectation, frozen },
      );
    } catch {
      context.limitations.push(`Independent review ${expectation.id} could not be validated.`);
    }
  }
  return unresolvedReview(context, expectation, selected);
};
