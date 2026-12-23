import type { z } from 'zod';
import {
  cellKey,
  type EvaluationResultsArtifact,
  type hostedEvalConfigSchema,
  type TrialCheck,
} from '@malm/eval-contracts';

type Trial = EvaluationResultsArtifact['execution']['trials'][number];
type Scenarios = z.infer<typeof hostedEvalConfigSchema>['scenarios'];

const findingVerdicts = {
  pass: 'passed',
  fail: 'failed',
  ungradable: 'ungradable',
  error: 'ungradable',
} as const;
const reviewVerdicts = {
  passed: 'passed',
  failed: 'failed',
  ungradable: 'ungradable',
  pending: 'pending',
  error: 'ungradable',
} as const;

/** Configured order first, then any result the configuration no longer names. */
const ids = (configured: { id: string }[], recorded: string[]) => [
  ...new Set([...configured.map(({ id }) => id), ...recorded]),
];

/** A trial listed without evidence: never started, or its evidence was lost. */
const hasNoEvidence = (trial: Trial) =>
  trial.result === 'not_graded' &&
  trial.grade_status === 'unavailable' &&
  trial.trace.status === 'unavailable' &&
  trial.started_at === undefined;

/** The trial scenario's requirements joined with its findings, then its expectations with its reviews. */
export const checksOf = (trial: Trial, scenarios: Scenarios): TrialCheck[] => {
  // Nothing was kept, so there is no check to wait for.
  if (hasNoEvidence(trial)) {
    return [];
  }
  const scenario = scenarios.find(({ id }) => id === trial.scenario_id);
  const requirements = scenario?.requirements ?? [];
  const expectations = scenario?.expectations ?? [];
  return [
    ...ids(
      requirements,
      trial.findings.map(({ requirement_id }) => requirement_id),
    ).map((id): TrialCheck => {
      const finding = trial.findings.find(({ requirement_id }) => requirement_id === id);
      return {
        id,
        kind: 'requirement',
        description: requirements.find((requirement) => requirement.id === id)?.description ?? null,
        verdict: finding ? findingVerdicts[finding.verdict] : 'pending',
        explanation: finding?.explanation ?? null,
        ...(finding?.details ? { details: finding.details } : {}),
      };
    }),
    ...ids(
      expectations,
      trial.reviews.map(({ expectation_id }) => expectation_id),
    ).map((id): TrialCheck => {
      const review = trial.reviews.find(({ expectation_id }) => expectation_id === id);
      return {
        id,
        kind: 'expectation',
        description: expectations.find((expectation) => expectation.id === id)?.text ?? null,
        verdict: review ? reviewVerdicts[review.grade] : 'pending',
        explanation: review?.explanation ?? null,
      };
    }),
  ];
};

const failedCommand = (trial: Trial, id: string) =>
  trial.findings.find((finding) => finding.requirement_id === id && finding.verdict === 'fail')
    ?.details?.command;

const withRepetitions = (check: TrialCheck, trial: Trial, trials: Trial[]): TrialCheck => {
  const command = check.kind === 'requirement' ? failedCommand(trial, check.id) : undefined;
  if (!command || !check.details) {
    return check;
  }
  const repetitions = trials
    .filter(
      (other) => cellKey(other) === cellKey(trial) && failedCommand(other, check.id) === command,
    )
    .map(({ repetition }) => repetition)
    .toSorted((a, b) => a - b);
  return { ...check, details: { ...check.details, repetitions } };
};

/** The stored document as a member reads it: one check list per trial. */
export const withChecks = (document: EvaluationResultsArtifact, scenarios: Scenarios) => ({
  ...document,
  execution: {
    ...document.execution,
    trials: document.execution.trials.map((trial) => ({
      ...trial,
      // The details are served once, on the check.
      findings: trial.findings.map(({ requirement_id, verdict, explanation }) => ({
        requirement_id,
        verdict,
        explanation,
      })),
      checks: checksOf(trial, scenarios).map((check) =>
        withRepetitions(check, trial, document.execution.trials),
      ),
    })),
  },
});
