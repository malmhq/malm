import { isDeepStrictEqual } from 'node:util';
import { readResultGrades } from './selection/read.ts';
import type { readResultTrials } from './selection/read.ts';
import type { ResultRevisionSelection } from './selection/revision.schema.ts';
import type { readExecutionRecord } from '../storage/execution-storage.ts';
import type { inspectExecutionOwner } from '../storage/execution-lock.ts';
import { scenarioResult } from '../grading/shared/scenario-result.ts';
import { configuredRequirements } from '../grading/shared/configured-requirements.ts';
import { readTrialEvidence } from '../evidence/read-evidence.ts';
import { summarizeEvidence } from './summarize-evidence.ts';
import { reportHash } from './html/state/report-state.ts';
import { readTrialInterruption } from './interruption/index.ts';
import { validateIndependentGrade } from '../grading/independent/validate-grade.ts';
import { readReviewProgress } from '../storage/review/read-review-progress.ts';
import { readAnalysisDocuments } from './analysis/input/documents.ts';

type Execution = Awaited<ReturnType<typeof readExecutionRecord>>;
type SavedTrials = Awaited<ReturnType<typeof readResultTrials>>;
type Scenario = Execution['config']['scenarios'][number];
type Grades = Awaited<ReturnType<typeof readResultGrades>>;
type Availability = 'available' | 'pending' | 'unavailable';

/** Everything one execution shares across its trial reads. */
export interface TrialReadContext {
  directory: string;
  execution: Execution;
  owner: Awaited<ReturnType<typeof inspectExecutionOwner>>;
  savedTrials: SavedTrials;
  revisions?: ResultRevisionSelection | undefined;
  /** Filled while reading: per-trial hashes of the sources and analysis documents. */
  sourceHashes: Map<string, string>;
  documentHashes: Map<string, string>;
}

type RecordedTrial = Parameters<typeof readTrialEvidence>[1];

const findTrialConfig = (execution: Execution, trial: RecordedTrial) => {
  const scenario = execution.config.scenarios.find((entry) => entry.id === trial.scenario_id);
  const agent = execution.config.agents.trials[trial.coding_agent_index];
  if (trial.execution_id !== execution.execution_id || !scenario || !agent) {
    throw new Error(
      'A trial does not match its saved execution configuration. Restore the original records; do not omit the trial from scoring.',
    );
  }
  return { scenario, agent };
};

const availability = (available: boolean, execution: Execution): Availability => {
  if (available) {
    return 'available';
  }
  return execution.status === 'running' ? 'pending' : 'unavailable';
};

type AcceptedGrade = NonNullable<NonNullable<Grades['latest']>['data']>;

const acceptedGrade = async (
  grades: Grades,
  reviewing: Awaited<ReturnType<typeof readReviewProgress>>,
  subject: { directory: string; trial: RecordedTrial; scenario: Scenario },
): Promise<AcceptedGrade | null> => {
  const { directory, trial, scenario } = subject;
  const selectedGrade = grades.latest?.data ?? null;
  const grade =
    selectedGrade && (await validateIndependentGrade(directory, selectedGrade, { trial, scenario }))
      ? selectedGrade
      : null;
  if (selectedGrade && !grade) {
    reviewing.summary.status = 'error';
    reviewing.summary.message =
      'The selected grade has an invalid evidence or review revision. No accepted grade was projected.';
  }
  return grade;
};

const assertGradeBelongsToTrial = (
  grade: AcceptedGrade | null,
  execution: Execution,
  trial: RecordedTrial,
) => {
  if (
    grade &&
    (grade.execution_id !== execution.execution_id || grade.trial_id !== trial.trial_id)
  ) {
    throw new Error(
      'A saved grade belongs to another trial. Restore the correct grade association before reading scenario results.',
    );
  }
};

const assertGradeMatchesScenario = (grade: AcceptedGrade | null, scenario: Scenario) => {
  if (
    grade &&
    (!isDeepStrictEqual(grade.checks.requirements, configuredRequirements(scenario)) ||
      !isDeepStrictEqual(
        grade.reviews.map((review) => ({ id: review.expectation_id, text: review.expectation })),
        scenario.expectations ?? [],
      ))
  ) {
    throw new Error(
      'Grade requirements differ from the saved scenario. Regrade using the original execution configuration before reading its result.',
    );
  }
};

const gradeChecks = (grade: AcceptedGrade | null, scenario: Scenario) =>
  grade?.checks ?? { requirements: scenario.requirements ?? [], findings: [] };

const trialOutcome = (trial: RecordedTrial, scenario: Scenario, grade: AcceptedGrade | null) => {
  const taskOutcome = grade?.basis?.task_outcome ?? trial.status;
  if (taskOutcome === 'failed') {
    return 'error' as const;
  }
  return taskOutcome === 'completed'
    ? scenarioResult(gradeChecks(grade, scenario), grade?.reviews)
    : ('not_graded' as const);
};

const gradeRevisionSummary = (source: Grades['revisions'][number]) =>
  source.status === 'available'
    ? {
        status: source.status,
        path: source.path,
        grade_id: source.data.grade_id,
        created_at: source.data.created_at,
      }
    : source;

const readDocuments = (
  directory: string,
  trial: RecordedTrial,
  subject: { scenario: Scenario; execution: Execution },
) =>
  subject.execution.status === 'running'
    ? null
    : readAnalysisDocuments(directory, trial, {
        preparation: Boolean(subject.scenario.preparation),
      });

const recordSourceHashes = (
  context: TrialReadContext,
  trial: RecordedTrial,
  sources: { grade: AcceptedGrade | null; evidence: unknown; documents: { sha256: string } | null },
) => {
  const { grade, evidence, documents } = sources;
  if (documents) {
    context.documentHashes.set(trial.trial_id, documents.sha256);
  }
  context.sourceHashes.set(
    trial.trial_id,
    reportHash(JSON.stringify({ trial, grade, evidence, documents: documents?.sha256 ?? null })),
  );
};

const reviewReference = (revisions: ResultRevisionSelection | undefined, trial: RecordedTrial) =>
  revisions?.find((entry) => entry.trial_id === trial.trial_id)?.judge_state;

export const readTrialResult = async (trial: RecordedTrial, context: TrialReadContext) => {
  const { directory, execution, owner, savedTrials, revisions } = context;
  const { scenario, agent } = findTrialConfig(execution, trial);
  const [grades, evidence, reviewing] = await Promise.all([
    readResultGrades(directory, { execution, trial, selection: revisions }),
    readTrialEvidence(directory, trial),
    readReviewProgress(directory, {
      execution,
      trial,
      owner,
      reference: reviewReference(revisions, trial),
    }),
  ]);
  const grade = await acceptedGrade(grades, reviewing, { directory, trial, scenario });
  assertGradeBelongsToTrial(grade, execution, trial);
  assertGradeMatchesScenario(grade, scenario);
  const interruption = await readTrialInterruption(directory, trial, agent.auth.kind);
  const documents = await readDocuments(directory, trial, { scenario, execution });
  recordSourceHashes(context, trial, { grade, evidence, documents });
  return {
    trial,
    record_status: availability(
      savedTrials.some((saved) => saved.trial_id === trial.trial_id),
      execution,
    ),
    coding_agent: agent,
    auth_method: agent.auth.kind,
    scenario,
    grading_policy: execution.grading_policy,
    judging: reviewing.summary,
    grade,
    grades: grades.revisions.map(gradeRevisionSummary),
    interruption,
    result: trialOutcome(trial, scenario, grade),
    grade_status: availability(Boolean(grade), execution),
    evidence: summarizeEvidence(evidence),
  };
};
