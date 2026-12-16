import { EvaluationError } from '../execution/errors.ts';
import { resultsErrors } from './errors.ts';
import type { getExecutionTrials } from '../execution/enumerate-trials.ts';
import type { readExecutionRecord } from '../storage/execution-storage.ts';
import type { readResultTrials } from './selection/read.ts';

type Execution = Awaited<ReturnType<typeof readExecutionRecord>>;
type ExpectedTrials = ReturnType<typeof getExecutionTrials>;
type SavedTrials = Awaited<ReturnType<typeof readResultTrials>>;

const assertSavedTrialsExpected = (savedTrials: SavedTrials, expectedTrials: ExpectedTrials) => {
  if (
    new Set(savedTrials.map((trial) => trial.trial_id)).size !== savedTrials.length ||
    savedTrials.some(
      (trial) => !expectedTrials.some((expected) => expected.trial_id === trial.trial_id),
    )
  ) {
    throw new EvaluationError(resultsErrors.trialRecordsUnexpected());
  }
};

const unsavedTrialRecord = (execution: Execution, expected: ExpectedTrials[number]) =>
  execution.selected_trial_ids && !execution.selected_trial_ids.includes(expected.trial_id)
    ? {
        ...expected,
        status: 'not_started' as const,
        reason: 'Trial was not selected for this execution request.',
      }
    : expected;

const assertIdentitiesMatch = (
  records: { scenario_id: string; coding_agent_index: number; repetition: number }[],
  expectedTrials: ExpectedTrials,
) => {
  for (const [index, trial] of records.entries()) {
    const expected = expectedTrials[index];
    if (
      !expected ||
      trial.scenario_id !== expected.scenario_id ||
      trial.coding_agent_index !== expected.coding_agent_index ||
      trial.repetition !== expected.repetition
    ) {
      throw new EvaluationError(resultsErrors.trialIdentityDiffersSchedule());
    }
  }
};

/** One validated record per scheduled trial, saved or not yet started. */
export const scheduledTrialRecords = (
  execution: Execution,
  savedTrials: SavedTrials,
  expectedTrials: ExpectedTrials,
) => {
  assertSavedTrialsExpected(savedTrials, expectedTrials);
  const records = expectedTrials.map(
    (expected) =>
      savedTrials.find((trial) => trial.trial_id === expected.trial_id) ??
      unsavedTrialRecord(execution, expected),
  );
  assertIdentitiesMatch(records, expectedTrials);
  return records;
};
