import { EvaluationError } from '../../../execution/errors.ts';
import { resultsErrors } from '../../errors.ts';
import {
  type EvaluationResultsArtifact,
  evaluationResultsArtifactSchemaVersion,
  evaluationResultsArtifactSchema,
  type EvaluationTraceArtifact,
  type ExecutionError,
} from '@malm/eval-contracts';
import { createTraceValueRedactor } from '../../trace/redact-trace-value.ts';
import { toCheckDetails } from './check-details/check-details.ts';
import type { EvaluationResults } from '../../read-results.ts';

type Execution = EvaluationResults['executions'][number];

type ArtifactSources = {
  tracePaths?: ReadonlyMap<string, string> | undefined;
  secrets?: string[] | undefined;
  traces?: EvaluationTraceArtifact[] | undefined;
};
type TrialEntry = Execution['trials'][number];

const publicError = (error: ExecutionError) => ({
  code: error.code,
  stage: error.stage,
  message: error.message,
  hint: error.hint,
});

type GradingBasis = NonNullable<TrialEntry['grade']>['basis'];

const toGradingBasis = (basis: GradingBasis) => ({
  task_execution_id: basis?.task_execution_id ?? null,
  task_outcome: basis?.task_outcome ?? null,
  ...toGradingHashes(basis),
});

const toGradingHashes = (basis: GradingBasis) => ({
  evidence_sha256: basis?.evidence?.sha256 ?? null,
  checks_sha256: basis?.checks?.sha256 ?? null,
});

const toGrading = (entry: TrialEntry) => {
  const { grade } = entry;
  if (!grade?.grading_policy) {
    return {};
  }
  return { grading: { policy: grade.grading_policy, ...toGradingBasis(grade.basis) } };
};

const toReviews = (entry: TrialEntry) =>
  entry.grade?.reviews.map((review) => ({
    expectation_id: review.expectation_id,
    grade: review.grade,
    explanation: review.explanation,
    supporting_interaction: review.supporting_interaction,
    attribution: review.attribution,
    judgment: review.judgment
      ? {
          judgment_id: review.judgment.judgment_id,
          attempt_id: review.judgment.attempt_id,
          sha256: review.judgment.sha256,
        }
      : null,
  })) ?? [];

const toFeedback = (entry: TrialEntry) =>
  'debrief' in entry.evidence && entry.evidence.debrief.status === 'available'
    ? {
        attribution: entry.evidence.debrief.attribution,
        interface_usage: entry.evidence.debrief.data.interface_usage,
        friction: entry.evidence.debrief.data.friction,
        helpful: entry.evidence.debrief.data.helpful,
      }
    : null;

const toTrialTimes = (entry: TrialEntry) => ({
  ...(entry.trial.started_at ? { started_at: entry.trial.started_at } : {}),
  ...(entry.trial.finished_at ? { finished_at: entry.trial.finished_at } : {}),
});

const toFindings = (entry: TrialEntry, { secrets, traces }: ArtifactSources) => {
  const redact = createTraceValueRedactor(secrets ?? []);
  const trace = traces?.find(({ trial_id }) => trial_id === entry.trial.trial_id);
  return (
    entry.grade?.checks.findings.map(({ requirement_id, verdict, explanation, observation }) => {
      const details = toCheckDetails(observation, { redact, trace });
      return { requirement_id, verdict, explanation, ...(details ? { details } : {}) };
    }) ?? []
  );
};

const toInterfaceCalls = (entry: TrialEntry) => {
  const calls = entry.grade?.checks.interface_calls;
  return calls ? { interface_calls: calls } : {};
};

const toTrial = (entry: TrialEntry, sources: ArtifactSources) => {
  const tracePaths = sources.tracePaths ?? new Map<string, string>();
  const { harness, model, host } = entry.coding_agent;
  return {
    trial_id: entry.trial.trial_id,
    attempt: entry.trial.attempt,
    scenario_id: entry.trial.scenario_id,
    repetition: entry.trial.repetition,
    execution_status: entry.trial.status,
    ...toTrialTimes(entry),
    coding_agent: harness,
    model,
    host,
    auth_method: entry.auth_method,
    ...(entry.trial.observed_coding_agent_version
      ? { coding_agent_version: entry.trial.observed_coding_agent_version }
      : {}),
    result: entry.result,
    grade_status: entry.grade_status,
    ...(entry.interruption ? { interruption: publicError(entry.interruption) } : {}),
    judging: entry.judging,
    ...toGrading(entry),
    trace: tracePaths.has(entry.trial.trial_id)
      ? { status: 'available', path: tracePaths.get(entry.trial.trial_id) }
      : { status: 'unavailable' },
    findings: toFindings(entry, sources),
    ...toInterfaceCalls(entry),
    reviews: toReviews(entry),
    limitations: entry.grade?.limitations ?? [],
    feedback: toFeedback(entry),
  };
};

const toScenarios = (execution: Execution) =>
  execution.trials
    .map(({ scenario }) => ({ id: scenario.id, task: scenario.prompt }))
    .filter((scenario, index, all) => all.findIndex(({ id }) => id === scenario.id) === index);

const toExecution = (execution: Execution, sources: ArtifactSources) => ({
  execution_id: execution.execution_id,
  company: execution.company,
  status: execution.status,
  created_at: execution.created_at,
  finished_at: execution.finished_at,
  failure: execution.failure ? publicError(execution.failure) : null,
  finalization_errors: execution.finalization_errors.map(publicError),
  grading_errors: execution.grading_errors,
  interface: execution.interface,
  candidate: execution.candidate,
  summary: execution.summary,
  ...(execution.takeaway ? { takeaway: execution.takeaway } : {}),
  coding_agents: execution.agents.map((agent) => ({
    coding_agent: agent.harness,
    model: agent.model,
    host: agent.host,
    summary: agent.summary,
    auth_method: agent.auth_method,
  })),
  scenarios: toScenarios(execution),
  trials: execution.trials.map((entry) => toTrial(entry, sources)),
});

export const toEvaluationResultsArtifact = (
  results: EvaluationResults,
  generatedAt: string,
  sources: ArtifactSources = {},
): EvaluationResultsArtifact => {
  const [execution] = results.executions;
  if (
    !execution ||
    results.executions.length !== 1 ||
    results.selection.scenario ||
    results.selection.trial
  ) {
    throw new EvaluationError(resultsErrors.artifactNeedsCompleteExecution());
  }

  return evaluationResultsArtifactSchema.parse({
    schema_version: evaluationResultsArtifactSchemaVersion,
    generated_at: generatedAt,
    evaluation_id: results.evaluation_id,
    execution: toExecution(execution, sources),
    report: 'report.html',
  });
};
