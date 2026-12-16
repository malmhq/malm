import { EvaluationError } from '../../../../execution/errors.ts';
import { resultsErrors } from '../../../errors.ts';
import { runRecordSchema, trialRecordSchema } from '@malm/eval-contracts';
import { readParsed } from './source-files.ts';
import type {
  AnalysisInput,
  NativeRecords,
  Scenario,
  SourceIdentity,
  TrialAgent,
  TrialRecord,
  TrialSource,
} from './types.ts';

const belongsToEntry = (trial: TrialRecord, source: TrialSource): boolean => {
  const expected = source.capture.entry;
  return (
    trial.trial_id === expected.trial_id &&
    trial.attempt === expected.attempt &&
    trial.scenario_id === expected.scenario_id &&
    trial.coding_agent_index === expected.coding_agent_index &&
    trial.repetition === expected.repetition
  );
};

export const readNativeRecords = async (
  source: TrialSource,
  identity: SourceIdentity,
): Promise<NativeRecords> => {
  const execution = await readParsed(source.read, 'execution.json', runRecordSchema);
  const trial = await readParsed(source.read, source.attempt.record, trialRecordSchema);
  if (
    execution.execution_id !== identity.execution_id ||
    execution.evaluation_id !== identity.evaluation_id ||
    trial.execution_id !== execution.execution_id ||
    !belongsToEntry(trial, source)
  ) {
    throw new EvaluationError(resultsErrors.nativeRecordsOtherTrial());
  }
  return { execution, trial };
};

export const frozenConfiguration = (
  config: AnalysisInput['config'],
  trial: TrialRecord,
): { scenario: Scenario; agent: TrialAgent } => {
  const scenario = config.scenarios.find((item) => item.id === trial.scenario_id);
  const agent = config.agents.trials[trial.coding_agent_index];
  if (!scenario || !agent) {
    throw new EvaluationError(resultsErrors.trialOutsideFrozenConfiguration());
  }
  return { scenario, agent };
};
