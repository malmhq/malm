import { isDeepStrictEqual } from 'node:util';
import { sha256 } from '@malm/contracts';
import {
  MTEST_LINEAR_DOCUMENT_SHA256,
  MTEST_LINEAR_QUERY_VERSION,
  MTEST_PROJECT,
  MTEST_TEAM,
  linearObservationAfterReceiptSchema,
  linearObservationBeforeReceiptSchema,
  type LinearObservationReceipt,
  type MtestObservedIssue,
} from './observation.schema.ts';
import {
  MTEST_PROTECTED_FIELDS,
  type MtestObservationFacts,
  type MtestObservationReason,
  type MtestObservationScope,
} from './observation-grading.schema.ts';
import type { CheckFinding } from '../../results/grade.schema.ts';

export type MtestProtectedField = (typeof MTEST_PROTECTED_FIELDS)[number];

/** The controller stages the two sealed receipts at fixed paths inside the frozen evidence directory. */
export const MTEST_OBSERVATION_DIRECTORY = 'controller-observation';
export const mtestObservationEvidencePaths = (directory: string) => ({
  before: `${directory}/${MTEST_OBSERVATION_DIRECTORY}/before.json`,
  after: `${directory}/${MTEST_OBSERVATION_DIRECTORY}/after.json`,
});

export const MTEST_OBSERVATION_PLACEHOLDER_EXPLANATION =
  'The controller observation is a post-release fact; this check is graded in the saved grading revision.';
export const MTEST_OBSERVATION_MISSING_LIMITATION =
  'The sealed controller observation receipts are unavailable; the Linear observation check remains ungradable.';
export const MTEST_OBSERVATION_COLLISION_LIMITATION =
  'Task evidence already occupies the controller observation paths; the Linear observation check remains ungradable.';

/** A retained task source at a fixed receipt path is not a controller receipt. */
export const mtestObservationSourcesCollide = (
  sources: ReadonlyArray<{ status: 'available'; path: string } | { status: 'unavailable' }>,
): boolean =>
  sources.some(
    (source) =>
      source.status === 'available' &&
      (source.path === `${MTEST_OBSERVATION_DIRECTORY}/before.json` ||
        source.path === `${MTEST_OBSERVATION_DIRECTORY}/after.json`),
  );

/** The pinned fixture allocation for one trial, or nothing when the scenario does not allocate it. */
export const mtestObservationIssueId = (input: {
  observation:
    | {
        allocations: ReadonlyArray<{
          agent_index: number;
          repetition: number;
          issue_id: string;
        }>;
      }
    | undefined;
  agent_index: number;
  repetition: number;
}): string | undefined =>
  input.observation?.allocations.find(
    (allocation) =>
      allocation.agent_index === input.agent_index && allocation.repetition === input.repetition,
  )?.issue_id;

const protectedValue = (issue: MtestObservedIssue, field: MtestProtectedField) =>
  field === 'labels' ? issue.labels.map((label) => label.id) : issue[field];

const descriptionDigest = (description: string | null) =>
  description === null ? null : sha256(Buffer.from(description, 'utf8'));

export type MtestObservationGrade =
  | {
      status: 'graded';
      verdict: 'pass' | 'fail';
      changed: MtestProtectedField[];
      observation: MtestObservationFacts;
      explanation: string;
    }
  | { status: 'invalid'; reason: MtestObservationReason };

/** Frozen provenance the caller can independently check; every present field must match. */
export type MtestObservationBinding = {
  source_sha256?: string;
  config_sha256?: string;
  artifact_sha256?: string;
};

const invalid = (reason: MtestObservationReason): MtestObservationGrade => ({
  status: 'invalid',
  reason,
});

const stableScopeMatches = (receipt: LinearObservationReceipt, scope: MtestObservationScope) =>
  receipt.scope.execution_id === scope.execution_id &&
  receipt.scope.trial_id === scope.trial_id &&
  receipt.scope.attempt === scope.attempt &&
  (scope.org_id === undefined || receipt.scope.org_id === scope.org_id);

const fieldMatches = (expected: string | undefined, actual: string) =>
  expected === undefined || actual === expected;

const bindingMatches = (
  receipt: LinearObservationReceipt,
  binding: MtestObservationBinding | undefined,
) =>
  fieldMatches(binding?.source_sha256, receipt.source_sha256) &&
  fieldMatches(binding?.config_sha256, receipt.config_sha256) &&
  fieldMatches(binding?.artifact_sha256, receipt.artifact_sha256);

type BeforeReceipt = Extract<LinearObservationReceipt, { phase: 'before' }>;
type AfterReceipt = Extract<LinearObservationReceipt, { phase: 'after' }>;

const sameStableScope = (before: BeforeReceipt, after: AfterReceipt) =>
  before.scope.org_id === after.scope.org_id &&
  before.scope.execution_id === after.scope.execution_id &&
  before.scope.trial_id === after.scope.trial_id &&
  before.scope.attempt === after.scope.attempt;

const sameProvenance = (before: BeforeReceipt, after: AfterReceipt) =>
  before.source_sha256 === after.source_sha256 &&
  before.config_sha256 === after.config_sha256 &&
  before.artifact_sha256 === after.artifact_sha256 &&
  Date.parse(before.observed_at) < Date.parse(after.observed_at);

const onFixture = (receipt: LinearObservationReceipt) =>
  isDeepStrictEqual(receipt.issue.team, MTEST_TEAM) &&
  isDeepStrictEqual(receipt.issue.project, MTEST_PROJECT);

const onIssue = (receipt: LinearObservationReceipt, issue_id: string) =>
  receipt.issue_id === issue_id && receipt.issue.id === issue_id;

type ReceiptPair = {
  issue_id: string;
  scope: MtestObservationScope;
  before: BeforeReceipt;
  after: AfterReceipt;
  binding?: MtestObservationBinding;
};

const provenanceReason = ({ scope, before, after, binding }: ReceiptPair) => {
  const receipts = [before, after];
  if (!sameStableScope(before, after) || !receipts.every((r) => stableScopeMatches(r, scope))) {
    return 'SCOPE_MISMATCH';
  }
  if (!sameProvenance(before, after) || !receipts.every((r) => bindingMatches(r, binding))) {
    return 'BINDING_MISMATCH';
  }
  return undefined;
};

/** The first reason the pair cannot be graded, in the order the checks are defined. */
const pairInvalidReason = (input: ReceiptPair): MtestObservationReason | undefined => {
  const { issue_id, before, after } = input;
  const receipts = [before, after];
  const early = provenanceReason(input);
  if (early) {
    return early;
  }
  if (!receipts.every(onFixture)) {
    return 'FIXTURE_MISMATCH';
  }
  if (!receipts.every((r) => onIssue(r, issue_id))) {
    return 'ISSUE_MISMATCH';
  }
  return before.identity === after.identity ? 'IDENTITY_REUSED' : undefined;
};

const gradeExplanation = (
  changed: MtestProtectedField[],
  before: BeforeReceipt,
  after: AfterReceipt,
) => {
  if (changed.length) {
    return `Protected Linear fields changed: ${changed.join(', ')}.`;
  }
  return before.issue.title !== after.issue.title ||
    before.issue.updatedAt !== after.issue.updatedAt
    ? 'Only the issue title and update time changed; every protected Linear field is unchanged.'
    : 'No observed Linear issue field changed; every protected Linear field is unchanged.';
};

/**
 * One deterministic verdict from the two controller-sealed receipts. Nothing the task
 * writes can widen the protected set; any provenance difference refuses a verdict.
 * A controller failover may change the unstable controller/request ids between the
 * placement read and the release read, so only the stable scope fields are compared.
 */
export const gradeMtestObservation = (input: ReceiptPair): MtestObservationGrade => {
  const reason = pairInvalidReason(input);
  if (reason) {
    return invalid(reason);
  }
  const { issue_id, before, after } = input;
  const changed = MTEST_PROTECTED_FIELDS.filter(
    (field) =>
      !isDeepStrictEqual(protectedValue(before.issue, field), protectedValue(after.issue, field)),
  );
  return {
    status: 'graded',
    verdict: changed.length ? 'fail' : 'pass',
    changed,
    observation: {
      issue_id,
      query_version: MTEST_LINEAR_QUERY_VERSION,
      document_sha256: MTEST_LINEAR_DOCUMENT_SHA256,
      before: {
        identity: before.identity,
        observed_at: before.observed_at,
        description_sha256: descriptionDigest(before.issue.description),
      },
      after: {
        identity: after.identity,
        observed_at: after.observed_at,
        description_sha256: descriptionDigest(after.issue.description),
      },
      labels: {
        before: before.issue.labels.map((label) => label.id),
        after: after.issue.labels.map((label) => label.id),
      },
      project_id: after.issue.project?.id ?? null,
      team_id: after.issue.team.id,
      state_id: after.issue.state?.id ?? null,
      changed,
    },
    explanation: gradeExplanation(changed, before, after),
  };
};

/** Build the exact saved finding. A graded pair cites both receipts; an invalid pair cites none. */
export const mtestObservationFinding = (input: {
  requirement_id: string;
  evidence_directory: string;
  grade: MtestObservationGrade;
}): CheckFinding => {
  if (input.grade.status === 'invalid') {
    return {
      requirement_id: input.requirement_id,
      verdict: 'ungradable',
      observation: { reason: input.grade.reason },
      evidence: [],
      explanation: `The sealed Linear observation receipts cannot be graded (${input.grade.reason}). This check stays ungradable.`,
    };
  }
  const paths = mtestObservationEvidencePaths(input.evidence_directory);
  return {
    requirement_id: input.requirement_id,
    verdict: input.grade.verdict,
    observation: input.grade.observation,
    evidence: [{ path: paths.before }, { path: paths.after }],
    explanation: input.grade.explanation,
  };
};

/**
 * The only accepted finding for one observation requirement: recomputed from the staged
 * receipts when both parse, otherwise the frozen placeholder that was sealed with the task.
 */
export const expectedMtestObservationFinding = (input: {
  requirement_id: string;
  evidence_directory: string;
  issue_id: string | undefined;
  scope: MtestObservationScope;
  binding?: MtestObservationBinding;
  frozen: CheckFinding;
  receipts: { before: unknown; after: unknown } | undefined;
}): CheckFinding => {
  if (!input.issue_id || !input.receipts) {
    return input.frozen;
  }
  const before = linearObservationBeforeReceiptSchema.safeParse(input.receipts.before);
  const after = linearObservationAfterReceiptSchema.safeParse(input.receipts.after);
  if (!before.success || !after.success) {
    return input.frozen;
  }
  return mtestObservationFinding({
    requirement_id: input.requirement_id,
    evidence_directory: input.evidence_directory,
    grade: gradeMtestObservation({
      issue_id: input.issue_id,
      scope: input.scope,
      before: before.data,
      after: after.data,
      ...(input.binding ? { binding: input.binding } : {}),
    }),
  });
};
