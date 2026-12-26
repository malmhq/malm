import type { Grade, ResultsTrial, TrialAgent, TrialRecord, AnalysisInput } from './types.ts';

const findingRows = (grade: Grade | null): ResultsTrial['findings'] =>
  grade?.checks.findings.map(({ requirement_id, verdict, explanation }) => ({
    requirement_id,
    verdict,
    explanation,
  })) ?? [];

const reviewRows = (grade: Grade | null): ResultsTrial['reviews'] =>
  grade?.reviews.map(
    ({
      expectation_id,
      grade: outcome,
      explanation,
      supporting_interaction,
      attribution,
      judgment,
    }) => ({
      expectation_id,
      grade: outcome,
      explanation,
      supporting_interaction,
      attribution,
      judgment: judgment
        ? {
            judgment_id: judgment.judgment_id,
            attempt_id: judgment.attempt_id,
            sha256: judgment.sha256,
          }
        : null,
    }),
  ) ?? [];

export const agentColumns = (agent: TrialAgent) => ({
  coding_agent: agent.harness,
  model: agent.model,
  host: agent.host,
  auth_method: agent.auth.kind,
});

/** The results row of a trial whose native evidence was retained. */
export const retainedTrialRow = (
  trial: TrialRecord,
  agent: TrialAgent,
  outcome: {
    result: ResultsTrial['result'];
    grade: Grade | null;
    tracePath: string | null;
    feedback: ResultsTrial['feedback'];
  },
): ResultsTrial => ({
  trial_id: trial.trial_id,
  attempt: trial.attempt,
  scenario_id: trial.scenario_id,
  repetition: trial.repetition,
  execution_status: trial.status,
  started_at: trial.started_at,
  finished_at: trial.finished_at,
  ...agentColumns(agent),
  result: outcome.result,
  grade_status: outcome.grade ? 'available' : 'unavailable',
  trace: outcome.tracePath
    ? { status: 'available', path: outcome.tracePath }
    : { status: 'unavailable' },
  findings: findingRows(outcome.grade),
  reviews: reviewRows(outcome.grade),
  limitations: outcome.grade?.limitations ?? [],
  feedback: outcome.feedback,
});

/** The results row of a trial that never produced a native checkpoint. */
export const unavailableTrialRow = (
  entry: AnalysisInput['unavailable'][number],
  agent: TrialAgent,
): ResultsTrial => ({
  trial_id: entry.trial_id,
  attempt: entry.attempt,
  scenario_id: entry.scenario_id,
  repetition: entry.repetition,
  execution_status: 'not_started',
  ...agentColumns(agent),
  result: 'not_graded',
  grade_status: 'unavailable',
  trace: { status: 'unavailable' },
  findings: [],
  reviews: [],
  limitations: ['No native task checkpoint was retained.'],
  feedback: null,
});
