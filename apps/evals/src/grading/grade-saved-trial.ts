import { EvaluationError } from '../execution/errors.ts';
import { gradingErrors } from './errors.ts';
import { readExecutionRecord } from '../storage/execution-storage.ts';
import { readTrialRecords } from '../storage/trial-storage.ts';
import { gradeIndependentTrial } from './independent/grade-independent-trial.ts';

/** Offline regrading uses saved execution inputs and evidence, never current config or live APIs. */
export const gradeSavedTrial = async (directory: string, trialId: string) => {
  const run = await readExecutionRecord(directory);
  const trials = await readTrialRecords(directory);
  const trial = trials.find((entry) => entry.trial_id === trialId);
  if (!trial) {
    throw new EvaluationError(gradingErrors.savedTrialNotRecorded(trialId));
  }
  if (trial.status === 'running' || trial.status === 'queued') {
    throw new EvaluationError(gradingErrors.trialStillActive());
  }
  return gradeIndependentTrial(directory, run, trial);
};
