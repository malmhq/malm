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
  type JudgeEvidenceManifest,
  type ReviewAttempt,
  type TrialRecord,
} from '@malm/eval-contracts';
import { resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import { validateReviewAgainstManifest, verifyReviewEvidence } from '../review/validate-review.ts';
import { frozenChecksSchema } from './frozen-checks.schema.ts';
import { evidenceDigest } from '../../evidence/review/package-evidence.ts';
import { readObservationReceipts } from './read-observation-receipts.ts';

/**
 * Every frozen finding must survive byte-for-byte; only a `linear-observation` finding may
 * differ, and then only as the deterministic recomputation from the staged receipts.
 */
interface GradeSubject {
  directory: string;
  grade: Grade;
  trial: TrialRecord;
  scenario: EvalScenario;
}

type Basis = NonNullable<Grade['basis']>;
type Review = Grade['reviews'][number];

interface VerifiedEvidence {
  evidenceDirectory?: string;
  manifest?: JudgeEvidenceManifest;
}

const sameChecksShape = (frozen: Grade['checks'], grade: Grade) =>
  isDeepStrictEqual(frozen.requirements, grade.checks.requirements) &&
  frozen.findings.length === grade.checks.findings.length &&
  isDeepStrictEqual(
    frozen.findings.map((finding) => finding.requirement_id),
    grade.checks.findings.map((finding) => finding.requirement_id),
  );

const observationRequirementIds = (scenario: EvalScenario) =>
  new Set(
    (scenario.requirements ?? [])
      .filter((requirement) => requirement.kind === 'linear-observation')
      .map((requirement) => requirement.id),
  );

interface ObservationContext {
  subject: GradeSubject;
  observationIds: Set<string>;
  evidencePath: string;
  issueId: ReturnType<typeof mtestObservationIssueId>;
  receipts: Awaited<ReturnType<typeof readObservationReceipts>> | undefined;
}

const observationFindingMatches = (
  finding: Grade['checks']['findings'][number],
  frozen: Grade['checks'],
  context: ObservationContext,
) => {
  const original = frozen.findings.find((entry) => entry.requirement_id === finding.requirement_id);
  if (!original) {
    return false;
  }
  if (!context.observationIds.has(finding.requirement_id)) {
    return isDeepStrictEqual(original, finding);
  }
  const { grade, trial } = context.subject;
  const expected = expectedMtestObservationFinding({
    requirement_id: finding.requirement_id,
    evidence_directory: context.evidencePath,
    issue_id: context.issueId,
    scope: {
      execution_id: grade.execution_id,
      trial_id: trial.trial_id,
      attempt: trial.attempt,
    },
    frozen: original,
    receipts: context.receipts,
  });
  return isDeepStrictEqual(expected, finding);
};

const buildObservationContext = async (
  subject: GradeSubject,
  evidencePath: string,
  manifest: JudgeEvidenceManifest,
): Promise<ObservationContext> => {
  const { directory, scenario, trial } = subject;
  const observationIds = observationRequirementIds(scenario);
  const receipts = mtestObservationSourcesCollide(manifest.sources)
    ? undefined
    : await readObservationReceipts(directory, evidencePath);
  const issueId = mtestObservationIssueId({
    observation: 'observation' in scenario ? scenario.observation : undefined,
    agent_index: trial.coding_agent_index,
    repetition: trial.repetition,
  });
  return { subject, observationIds, evidencePath, issueId, receipts };
};

const checksMatch = async (
  subject: GradeSubject,
  frozen: Grade['checks'],
  manifest: JudgeEvidenceManifest | undefined,
) => {
  const { grade, scenario } = subject;
  if (!sameChecksShape(frozen, grade)) {
    return false;
  }
  const observationIds = observationRequirementIds(scenario);
  if (!observationIds.size) {
    return isDeepStrictEqual(frozen, grade.checks);
  }
  const evidence = grade.basis?.evidence;
  if (!evidence || !manifest) {
    return false;
  }
  const context = await buildObservationContext(subject, evidence.path, manifest);
  return grade.checks.findings.every((finding) =>
    observationFindingMatches(finding, frozen, context),
  );
};

/** Resolves and verifies the pinned evidence package; `false` means the pin does not belong to this trial. */
const verifyBasisEvidence = async (
  subject: GradeSubject,
  basis: Basis,
): Promise<VerifiedEvidence | false> => {
  if (!basis.evidence) {
    return {};
  }
  const evidenceDirectory = await resolveEvidencePath(subject.directory, basis.evidence.path);
  const manifest = await verifyReviewEvidence(evidenceDirectory, basis.evidence.sha256);
  if (
    manifest.execution_id !== subject.grade.execution_id ||
    manifest.trial_id !== subject.trial.trial_id
  ) {
    return false;
  }
  return { evidenceDirectory, manifest };
};

const frozenChecksValid = async (
  subject: GradeSubject,
  basis: Basis,
  verified: VerifiedEvidence,
) => {
  const { checks } = basis;
  if (!checks) {
    return true;
  }
  const bytes = await readFile(await resolveEvidencePath(subject.directory, checks.path));
  if (evidenceDigest(bytes) !== checks.sha256 || !basis.evidence) {
    return false;
  }
  const frozen = frozenChecksSchema.parse(parseJson(bytes.toString('utf8')));
  return (
    frozen.task_execution_id === basis.task_execution_id &&
    frozen.task_outcome === basis.task_outcome &&
    frozen.evidence_sha256 === basis.evidence.sha256 &&
    (await checksMatch(subject, frozen.checks, verified.manifest))
  );
};

type Judgment = NonNullable<Review['judgment']>;

type CompletedAttempt = Extract<ReviewAttempt, { status: 'completed' }>;

const attemptMatchesTrial = (attempt: CompletedAttempt, subject: GradeSubject, basis: Basis) =>
  attempt.execution_id === subject.grade.execution_id &&
  attempt.trial_id === subject.trial.trial_id &&
  attempt.task_execution_id === basis.task_execution_id &&
  attempt.evidence_sha256 === basis.evidence?.sha256;

const attemptMatchesReview = (attempt: CompletedAttempt, review: Review, judgment: Judgment) =>
  attempt.attempt_id === judgment.attempt_id &&
  attempt.judgment_id === judgment.judgment_id &&
  attempt.expectation_id === review.expectation_id &&
  attempt.expectation === review.expectation &&
  attempt.expectation_sha256 === evidenceDigest(review.expectation) &&
  attempt.judgment.grade === review.grade &&
  attempt.judgment.explanation === review.explanation;

interface ReviewScope {
  subject: GradeSubject;
  basis: Basis;
  verified: VerifiedEvidence;
}

const reviewValid = async ({ subject, basis, verified }: ReviewScope, review: Review) => {
  const { judgment } = review;
  if (!judgment) {
    return true;
  }
  const bytes = await readFile(await resolveEvidencePath(subject.directory, judgment.path));
  if (evidenceDigest(bytes) !== judgment.sha256) {
    return false;
  }
  const attempt = reviewAttemptSchema.parse(parseJson(bytes.toString('utf8')));
  if (
    attempt.status !== 'completed' ||
    !attemptMatchesTrial(attempt, subject, basis) ||
    !attemptMatchesReview(attempt, review, judgment)
  ) {
    return false;
  }
  const { manifest, evidenceDirectory } = verified;
  if (!manifest || !evidenceDirectory) {
    return false;
  }
  await validateReviewAgainstManifest(JSON.stringify(attempt.judgment), {
    expectationId: review.expectation_id,
    directory: evidenceDirectory,
    manifest,
  });
  return true;
};

const validateBasis = async (subject: GradeSubject, basis: Basis) => {
  const verified = await verifyBasisEvidence(subject, basis);
  if (!verified) {
    return false;
  }
  if (!(await frozenChecksValid(subject, basis, verified))) {
    return false;
  }
  for (const review of subject.grade.reviews) {
    if (!(await reviewValid({ subject, basis, verified }, review))) {
      return false;
    }
  }
  return true;
};

/** Reads validate pinned revisions; neither newer reviews nor feedback can replace them. */
export const validateIndependentGrade = async (subject: GradeSubject) => {
  const basis = subject.grade.basis;
  if (!basis || basis.task_execution_id !== (subject.trial.harbor_trial_id ?? null)) {
    return false;
  }
  try {
    return await validateBasis(subject, basis);
  } catch {
    return false;
  }
};
