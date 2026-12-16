import type { EvalConfig, EvalRunRecord, TrialRecord } from '@malm/eval-contracts';
import { trialRecordSchema, trialForId } from '@malm/eval-contracts';
import { modelCredentialNames } from '../../credentials.ts';
import { assignedConcurrencySchema } from './assignment.schema.ts';
import { EvaluationError } from '../errors.ts';
import { executionFailures } from '../errors.catalogue.ts';
import { InvariantError } from '@malm/contracts';

export const executionConcurrency = (requested: number, effective?: number) => {
  const value = assignedConcurrencySchema.parse(effective ?? requested);
  if (value > requested) {
    throw new InvariantError(
      'Effective concurrency cannot exceed the accepted execution configuration.',
    );
  }
  return value;
};

export const assignedAttempts = (
  record: Pick<EvalRunRecord, 'execution_id' | 'config' | 'trials'>,
  attempts: TrialRecord[],
) => {
  const selected = attempts.map((trial) => trialRecordSchema.parse(trial));
  const expected = record.trials && new Map(record.trials.map((trial) => [trial.trial_id, trial]));
  if (
    !selected.length ||
    new Set(selected.map((trial) => trial.trial_id)).size !== selected.length ||
    selected.some((trial) => {
      const entry = expected
        ? expected.get(trial.trial_id)
        : trialForId(record.execution_id, record.config, trial.trial_id);
      return (
        trial.execution_id !== record.execution_id ||
        trial.status !== 'queued' ||
        !entry ||
        entry.scenario_id !== trial.scenario_id ||
        entry.coding_agent_index !== trial.coding_agent_index ||
        entry.repetition !== trial.repetition
      );
    })
  ) {
    throw new EvaluationError(executionFailures.assignedAttemptsMismatch);
  }
  return selected;
};

export const assignedEnvironmentConfig = (config: EvalConfig, attempts: TrialRecord[]) => {
  const selected = new Set(attempts.map((trial) => trial.coding_agent_index));
  const trials = config.agents.trials.filter((_agent, index) => selected.has(index));
  // The controller runs reviewers and analysts with their own keys; a runtime needs only its trials' keys.
  const agents = { trials };
  const activeCredentials = new Set(modelCredentialNames({ agents }));
  const unusedCredentials = new Set(
    modelCredentialNames(config).filter((name) => !activeCredentials.has(name)),
  );
  return {
    ...config,
    agents,
    env: Object.fromEntries(
      Object.entries(config.env ?? {}).filter(([name]) => !unusedCredentials.has(name)),
    ),
  };
};
