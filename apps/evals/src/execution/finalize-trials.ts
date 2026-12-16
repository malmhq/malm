import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { enoentErrorSchema } from './finalize-trials.schema.ts';
import { parseJson, type RuntimeValue } from '@malm/contracts';
import { trialRecordSchema, type TrialRecord, type ExecutionError } from '@malm/eval-contracts';
import { saveTrialRecord, trialAttemptDirectory } from '../storage/trial-storage.ts';
import { describeExecutionError, evalErrors, EvaluationError } from './errors.ts';
import { executionFailures } from './errors.catalogue.ts';

type FinalStatus = 'completed' | 'failed' | 'cancelled';

interface FinalizeOptions {
  status: FinalStatus;
  harborLaunched: boolean;
}

const identityFields = [
  'execution_id',
  'trial_id',
  'attempt',
  'scenario_id',
  'coding_agent_index',
  'repetition',
] as const;

/** A missing record is the scheduled trial itself, but only while Harbor never launched. */
const readSavedTrial = async (path: string, expected: TrialRecord, harborLaunched: boolean) => {
  const text = await readFile(path, 'utf8').catch((error: RuntimeValue) => {
    if (!harborLaunched && enoentErrorSchema.safeParse(error).success) {
      return null;
    }
    throw error;
  });
  return text === null ? expected : trialRecordSchema.parse(parseJson(text));
};

const assertSameTrial = (trial: TrialRecord, expected: TrialRecord) => {
  if (identityFields.some((field) => trial[field] !== expected[field])) {
    throw new EvaluationError(executionFailures.trialIdentityMismatch);
  }
};

const closedStatus = (trial: TrialRecord, status: FinalStatus) => {
  if (trial.status === 'queued') {
    return 'not_started' as const;
  }
  return status === 'cancelled' ? ('cancelled' as const) : ('failed' as const);
};

const closeUnfinished = (trial: TrialRecord, status: FinalStatus): TrialRecord => ({
  ...trial,
  status: closedStatus(trial, status),
  finished_at: new Date().toISOString(),
  reason:
    trial.status === 'queued'
      ? `The run ended (${status}) before this trial started.`
      : `The run ended (${status}) without a final trial event. Evidence may be incomplete.`,
});

const savedTrialPath = (directory: string, expected: TrialRecord) =>
  join(trialAttemptDirectory(directory, expected), 'trial.json');

const finalizeTrial = async (
  directory: string,
  expected: TrialRecord,
  options: FinalizeOptions,
) => {
  const path = savedTrialPath(directory, expected);
  const trial = await readSavedTrial(path, expected, options.harborLaunched);
  assertSameTrial(trial, expected);
  if (trial.status !== 'queued' && trial.status !== 'running') {
    return trial;
  }
  const closed = closeUnfinished(trial, options.status);
  await saveTrialRecord(directory, closed);
  return closed;
};

/** Finalize independently: one unreadable record must not prevent saving the others. */
export const finalizeTrials = async (
  directory: string,
  scheduled: TrialRecord[],
  options: FinalizeOptions,
) => {
  const trials: TrialRecord[] = [];
  const errors: ExecutionError[] = [];
  for (const expected of scheduled) {
    try {
      trials.push(await finalizeTrial(directory, expected, options));
    } catch (error) {
      const fallback = evalErrors.trialFinalizationFailed(
        expected.execution_id,
        expected.trial_id,
        savedTrialPath(directory, expected),
      );
      errors.push(error instanceof Error ? describeExecutionError(error, fallback) : fallback);
    }
  }
  return { trials, errors };
};
