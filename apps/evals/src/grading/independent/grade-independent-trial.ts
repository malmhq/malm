import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import type { z } from 'zod';
import type { reviewStateReferenceSchema } from '../../storage/review/state-reference.schema.ts';
import { v4 as randomUUID } from 'uuid';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { parseJson } from '@malm/contracts';
import {
  gradeSchema,
  MTEST_OBSERVATION_COLLISION_LIMITATION,
  MTEST_OBSERVATION_MISSING_LIMITATION,
  expectedMtestObservationFinding,
  mtestObservationIssueId,
  mtestObservationSourcesCollide,
  type Grade,
  type EvalExecutionRecord,
  type TrialRecord,
} from '@malm/eval-contracts';
import {
  gradeExpectation,
  type FrozenEvidence,
  type GradeBasis,
  type GradingContext,
  type ReviewState,
  type Scenario,
} from './grade-reviews.ts';
import { readAutomaticReviewState } from '../../storage/review/read-automatic-state.ts';
import { resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import { evidenceDigest } from '../../evidence/review/package-evidence.ts';
import { verifyReviewEvidence } from '../review/validate-review.ts';
import { frozenChecksSchema } from './frozen-checks.schema.ts';
import { saveGrade } from '../../storage/grade-storage.ts';
import { scenarioResult } from '../shared/scenario-result.ts';
import { configuredRequirements } from '../shared/configured-requirements.ts';
import { readObservationReceipts } from './read-observation-receipts.ts';

const loadFrozenEvidence = async (
  context: GradingContext,
  references: {
    checks: NonNullable<GradeBasis['checks']>;
    snapshot: NonNullable<GradeBasis['evidence']>;
  },
): Promise<FrozenEvidence | undefined> => {
  const { directory, run, trial, scenario } = context;
  try {
    const bytes = await readFile(await resolveEvidencePath(directory, references.checks.path));
    if (evidenceDigest(bytes) !== references.checks.sha256) {
      throw new EvaluationError(gradingErrors.frozenChecksChanged());
    }
    const frozen = frozenChecksSchema.parse(parseJson(bytes.toString('utf8')));
    if (
      frozen.task_execution_id !== trial.harbor_trial_id ||
      frozen.evidence_sha256 !== references.snapshot.sha256 ||
      !isDeepStrictEqual(frozen.checks.requirements, configuredRequirements(scenario))
    ) {
      throw new EvaluationError(gradingErrors.frozenChecksOtherInputs());
    }
    const manifest = await verifyReviewEvidence(
      await resolveEvidencePath(directory, references.snapshot.path),
      references.snapshot.sha256,
    );
    if (manifest.execution_id !== run.execution_id || manifest.trial_id !== trial.trial_id) {
      throw new EvaluationError(gradingErrors.frozenManifestOtherTrial());
    }
    context.limitations.push(...frozen.limitations);
    return {
      checks: frozen.checks,
      reference: references.checks,
      snapshot: references.snapshot,
      taskOutcome: frozen.task_outcome,
      manifest,
    };
  } catch {
    context.limitations.push('Frozen deterministic checks could not be validated.');
    return undefined;
  }
};

/** Replace frozen findings for linear-observation requirements with the receipt-backed result. */
const applyObservationFindings = async (
  context: GradingContext,
  frozen: FrozenEvidence,
): Promise<Grade['checks']> => {
  const { directory, run, trial, scenario, limitations } = context;
  const observationRequirements = (scenario.requirements ?? []).filter(
    (requirement) => requirement.kind === 'linear-observation',
  );
  if (!observationRequirements.length) {
    return frozen.checks;
  }
  const collision = mtestObservationSourcesCollide(frozen.manifest.sources);
  const receipts = collision
    ? undefined
    : await readObservationReceipts(directory, frozen.snapshot.path);
  const missing = receipts ? undefined : MTEST_OBSERVATION_MISSING_LIMITATION;
  const limitation = collision ? MTEST_OBSERVATION_COLLISION_LIMITATION : missing;
  if (limitation) {
    limitations.push(limitation);
  }
  const issueId = mtestObservationIssueId({
    observation: 'observation' in scenario ? scenario.observation : undefined,
    agent_index: trial.coding_agent_index,
    repetition: trial.repetition,
  });
  const findings = frozen.checks.findings.map((finding) => {
    if (!observationRequirements.some((entry) => entry.id === finding.requirement_id)) {
      return finding;
    }
    return expectedMtestObservationFinding({
      requirement_id: finding.requirement_id,
      evidence_directory: frozen.snapshot.path,
      issue_id: issueId,
      scope: {
        execution_id: run.execution_id,
        trial_id: trial.trial_id,
        attempt: trial.attempt,
      },
      frozen: finding,
      receipts,
    });
  });
  return { ...frozen.checks, findings };
};

const unavailableFindings = (scenario: Scenario): Grade['checks']['findings'] =>
  (scenario.requirements ?? []).map((requirement) => ({
    requirement_id: requirement.id,
    verdict: 'error',
    observation: null,
    evidence: [],
    explanation: 'Frozen deterministic evidence could not be graded.',
    error: {
      code: 'FROZEN_CHECKS_UNAVAILABLE',
      message: 'No valid frozen check revision is available.',
      hint: 'Preserve the snapshot and recover grading from saved evidence. Do not replay task actions to refresh a report.',
    },
  }));

const isTerminal = (
  run: EvalExecutionRecord,
  trial: TrialRecord,
  state: ReviewState | null,
): boolean =>
  run.status !== 'running' ||
  (state
    ? ['error', 'cancelled', 'completed'].includes(state.status)
    : !['running', 'queued'].includes(trial.status));

/** Pin the assigned revision identity, parsed against the grade schema. */
const pinnedRevision = (assigned: Pick<Grade, 'grade_id' | 'created_at'> | undefined) =>
  assigned === undefined
    ? undefined
    : {
        grade_id: gradeSchema.shape.grade_id.parse(assigned.grade_id),
        created_at: gradeSchema.shape.created_at.parse(assigned.created_at),
      };

const initialLimitations = (state: ReviewState | null, source: { status: string }): string[] =>
  [
    state?.error ??
      (source.status !== 'available' ? 'No current independent review state was retained.' : ''),
  ].filter(Boolean);

type IndependentGrading = {
  directory: string;
  run: EvalExecutionRecord;
  trial: TrialRecord;
  revision?: Pick<Grade, 'grade_id' | 'created_at'> | undefined;
  reviewState?: z.infer<typeof reviewStateReferenceSchema> | undefined;
};

const frozenFor = (context: GradingContext) => {
  const { state } = context;
  return state?.checks && state.snapshot
    ? loadFrozenEvidence(context, { checks: state.checks, snapshot: state.snapshot })
    : undefined;
};

/** Frozen checks, their findings and the per-expectation reviews, with limitations collected in the context. */
const collectGrading = async (context: GradingContext) => {
  const { scenario } = context;
  const frozen = await frozenFor(context);
  let checks: Grade['checks'] = frozen
    ? await applyObservationFindings(context, frozen)
    : { requirements: scenario.requirements ?? [], findings: [] };
  const reviews: Grade['reviews'] = [];
  for (const expectation of scenario.expectations ?? []) {
    reviews.push(await gradeExpectation(context, expectation, frozen));
  }
  if (!frozen && context.terminal) {
    checks = { ...checks, findings: unavailableFindings(scenario) };
  }
  return { frozen, checks, reviews };
};

const gradeBasis = (context: GradingContext, frozen: FrozenEvidence | undefined) => ({
  task_execution_id: context.trial.harbor_trial_id ?? null,
  task_outcome: frozen?.taskOutcome ?? null,
  evidence: context.state?.snapshot ?? null,
  checks: frozen?.reference ?? null,
});

const buildGrade = async (
  context: GradingContext,
  revision: ReturnType<typeof pinnedRevision>,
): Promise<Grade> => {
  const { frozen, checks, reviews } = await collectGrading(context);
  const grade = gradeSchema.parse({
    grade_id: revision?.grade_id ?? randomUUID(),
    execution_id: context.run.execution_id,
    trial_id: context.trial.trial_id,
    created_at: revision?.created_at ?? new Date().toISOString(),
    grader: { name: 'independent-interface-checks', version: '1.0.0' },
    grading_policy: 'independent-v1',
    basis: gradeBasis(context, frozen),
    checks,
    reviews,
    limitations: [...new Set(context.limitations)],
  });
  if (revision && Buffer.byteLength(JSON.stringify(grade, null, 2)) > 1024 ** 2) {
    throw new EvaluationError(gradingErrors.gradeExceedsHostedLimit());
  }
  return grade;
};

/** Project pinned independent revisions without consulting feedback or launching any model. */
export const gradeIndependent = async (input: IndependentGrading) => {
  const { directory, run, trial } = input;
  const revision = pinnedRevision(input.revision);
  const scenario = run.config.scenarios.find((entry) => entry.id === trial.scenario_id);
  if (!scenario) {
    throw new EvaluationError(gradingErrors.independentPolicyMissing());
  }
  const source = await readAutomaticReviewState(directory, {
    execution: run,
    trial,
    reference: input.reviewState,
  });
  const state = source.status === 'available' ? source.data : null;
  const grade = await buildGrade(
    {
      directory,
      run,
      trial,
      scenario,
      state,
      terminal: isTerminal(run, trial, state),
      limitations: initialLimitations(state, source),
    },
    revision,
  );
  return {
    grade,
    result: scenarioResult(grade.checks, grade.reviews),
    path: await saveGrade(directory, grade),
  };
};

export const gradeIndependentTrial = (
  directory: string,
  run: EvalExecutionRecord,
  trial: TrialRecord,
) => gradeIndependent({ directory, run, trial });
