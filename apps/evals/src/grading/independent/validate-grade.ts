import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { parseJson } from '@malm/contracts';
import {
  expectedMtestObservationFinding,
  reviewAttemptSchema,
  mtestObservationIssueId,
  mtestObservationSourcesCollide,
  type Grade,
  type EvalScenario,
  type ReviewEvidenceManifest,
  type ReviewAttempt,
  type TrialRecord,
} from '@malm/eval-contracts';
import { resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import {
  validateReviewAgainstManifest,
  verifyReviewEvidence,
  type ReviewSnapshot,
} from '../review/validate-review.ts';
import { frozenChecksSchema } from './frozen-checks.schema.ts';
import { evidenceDigest } from '../../evidence/review/package-evidence.ts';
import { readObservationReceipts } from './read-observation-receipts.ts';

type GradeContext = {
  directory: string;
  grade: Grade;
  trial: TrialRecord;
  scenario: EvalScenario;
};
type Basis = NonNullable<Grade['basis']>;
type GradeReview = Grade['reviews'][number];
type ReviewRevision = NonNullable<GradeReview['judgment']>;
type CompletedAttempt = Extract<ReviewAttempt, { status: 'completed' }>;

const sameRequirements = (frozen: Grade['checks'], current: Grade['checks']) =>
  isDeepStrictEqual(frozen.requirements, current.requirements) &&
  frozen.findings.length === current.findings.length &&
  isDeepStrictEqual(
    frozen.findings.map((finding) => finding.requirement_id),
    current.findings.map((finding) => finding.requirement_id),
  );

const observationFindingsMatch = async (
  { directory, grade, trial, scenario }: GradeContext,
  frozen: Grade['checks'],
  {
    observationIds,
    manifest,
  }: { observationIds: Set<string>; manifest: ReviewEvidenceManifest | undefined },
) => {
  const evidence = grade.basis?.evidence;
  if (!evidence || !manifest) {
    return false;
  }
  const receipts = mtestObservationSourcesCollide(manifest.sources)
    ? undefined
    : await readObservationReceipts(directory, evidence.path);
  const issueId = mtestObservationIssueId({
    observation: 'observation' in scenario ? scenario.observation : undefined,
    agent_index: trial.coding_agent_index,
    repetition: trial.repetition,
  });
  return grade.checks.findings.every((finding) => {
    const original = frozen.findings.find(
      (entry) => entry.requirement_id === finding.requirement_id,
    );
    if (!original) {
      return false;
    }
    if (!observationIds.has(finding.requirement_id)) {
      return isDeepStrictEqual(original, finding);
    }
    const expected = expectedMtestObservationFinding({
      requirement_id: finding.requirement_id,
      evidence_directory: evidence.path,
      issue_id: issueId,
      scope: {
        execution_id: grade.execution_id,
        trial_id: trial.trial_id,
        attempt: trial.attempt,
      },
      frozen: original,
      receipts,
    });
    return isDeepStrictEqual(expected, finding);
  });
};

/**
 * Every frozen finding must survive byte-for-byte; only a `linear-observation` finding may
 * differ, and then only as the deterministic recomputation from the staged receipts.
 */
const checksMatch = async (
  context: GradeContext,
  frozen: Grade['checks'],
  manifest: ReviewEvidenceManifest | undefined,
) => {
  if (!sameRequirements(frozen, context.grade.checks)) {
    return false;
  }
  const observationIds = new Set(
    (context.scenario.requirements ?? [])
      .filter((requirement) => requirement.kind === 'linear-observation')
      .map((requirement) => requirement.id),
  );
  if (!observationIds.size) {
    return isDeepStrictEqual(frozen, context.grade.checks);
  }
  return observationFindingsMatch(context, frozen, { observationIds, manifest });
};

/** Throws when the evidence snapshot changed or belongs to another trial. */
const verifyGradeEvidence = async (
  { directory, grade, trial }: GradeContext,
  basis: Basis,
): Promise<ReviewSnapshot | undefined> => {
  if (!basis.evidence) {
    return undefined;
  }
  const evidenceDirectory = await resolveEvidencePath(directory, basis.evidence.path);
  const manifest = await verifyReviewEvidence(evidenceDirectory, basis.evidence.sha256);
  if (manifest.execution_id !== grade.execution_id || manifest.trial_id !== trial.trial_id) {
    throw new EvaluationError(gradingErrors.evidenceManifestOtherTrial());
  }
  return { directory: evidenceDirectory, manifest };
};

const frozenChecksMatch = async (
  context: GradeContext,
  basis: Basis,
  snapshot: ReviewSnapshot | undefined,
) => {
  if (!basis.checks) {
    return true;
  }
  const bytes = await readFile(await resolveEvidencePath(context.directory, basis.checks.path));
  if (evidenceDigest(bytes) !== basis.checks.sha256 || !basis.evidence) {
    return false;
  }
  const frozen = frozenChecksSchema.parse(parseJson(bytes.toString('utf8')));
  return (
    frozen.task_execution_id === basis.task_execution_id &&
    frozen.task_outcome === basis.task_outcome &&
    frozen.evidence_sha256 === basis.evidence.sha256 &&
    (await checksMatch(context, frozen.checks, snapshot?.manifest))
  );
};

const attemptMatchesTrial = (
  attempt: CompletedAttempt,
  { grade, trial }: GradeContext,
  basis: Basis,
) =>
  attempt.execution_id === grade.execution_id &&
  attempt.trial_id === trial.trial_id &&
  attempt.task_execution_id === basis.task_execution_id &&
  attempt.evidence_sha256 === basis.evidence?.sha256;

const attemptMatchesReview = (
  attempt: CompletedAttempt,
  review: GradeReview,
  revision: ReviewRevision,
) =>
  attempt.attempt_id === revision.attempt_id &&
  attempt.judgment_id === revision.judgment_id &&
  attempt.expectation_id === review.expectation_id &&
  attempt.expectation === review.expectation &&
  attempt.expectation_sha256 === evidenceDigest(review.expectation) &&
  attempt.judgment.grade === review.grade &&
  attempt.judgment.explanation === review.explanation;

const readCompletedAttempt = async (directory: string, revision: ReviewRevision) => {
  const bytes = await readFile(await resolveEvidencePath(directory, revision.path));
  if (evidenceDigest(bytes) !== revision.sha256) {
    return undefined;
  }
  const attempt = reviewAttemptSchema.parse(parseJson(bytes.toString('utf8')));
  return attempt.status === 'completed' ? attempt : undefined;
};

const reviewMatches = async (
  context: GradeContext & { snapshot: ReviewSnapshot | undefined },
  basis: Basis,
  review: GradeReview,
) => {
  if (!review.judgment) {
    return true;
  }
  const attempt = await readCompletedAttempt(context.directory, review.judgment);
  if (
    !attempt ||
    !attemptMatchesTrial(attempt, context, basis) ||
    !attemptMatchesReview(attempt, review, review.judgment) ||
    !context.snapshot
  ) {
    return false;
  }
  await validateReviewAgainstManifest(
    JSON.stringify(attempt.judgment),
    review.expectation_id,
    context.snapshot,
  );
  return true;
};

/** Reads validate pinned revisions; neither newer reviews nor feedback can replace them. */
export const validateIndependentGrade = async (
  directory: string,
  grade: Grade,
  { trial, scenario }: { trial: TrialRecord; scenario: EvalScenario },
) => {
  const basis = grade.basis;
  if (!basis || basis.task_execution_id !== (trial.harbor_trial_id ?? null)) {
    return false;
  }
  const context = { directory, grade, trial, scenario };
  try {
    const snapshot = await verifyGradeEvidence(context, basis);
    if (!(await frozenChecksMatch(context, basis, snapshot))) {
      return false;
    }
    for (const review of grade.reviews) {
      if (!(await reviewMatches({ ...context, snapshot }, basis, review))) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
};
