import { EvaluationError } from '../../execution/errors.ts';
import { evidenceErrors } from '../errors.ts';
import { readExecutionRecord } from '../../storage/execution-storage.ts';
import { readTrialRecords } from '../../storage/trial-storage.ts';
import type { ReviewEvidenceInput } from './review-evidence.schema.ts';
import { readScenarioHandoff } from './read-scenario-handoff.ts';

export type ExecutionRecord = Awaited<ReturnType<typeof readExecutionRecord>>;
export type Scenario = ExecutionRecord['config']['scenarios'][number];
export type Handoff = Awaited<ReturnType<typeof readScenarioHandoff>>;
export type Trial = Awaited<ReturnType<typeof readTrialRecords>>[number];

/** The recorded trial and its scenario, refusing a trial that is still running. */
export const loadPackagingTarget = async (input: ReviewEvidenceInput) => {
  const execution = await readExecutionRecord(input.runDirectory);
  const trial = (await readTrialRecords(input.runDirectory)).find(
    (item) => item.trial_id === input.trialId,
  );
  const handoff = await readScenarioHandoff(input, execution.execution_id, trial);
  if (
    !trial ||
    (!handoff &&
      (execution.status === 'running' || trial.status === 'running' || trial.status === 'queued'))
  ) {
    throw new EvaluationError(evidenceErrors.reviewTargetNotFinalized());
  }
  const scenario = execution.config.scenarios.find((item) => item.id === trial.scenario_id);
  if (!scenario) {
    throw new EvaluationError(evidenceErrors.originalScenarioMissing());
  }
  return { execution, trial, handoff, scenario };
};

export const snapshotLimitations = (handoff: Handoff): string[] => [
  ...(handoff?.gaps ?? []),
  'This snapshot accounts for retained sources, not unrecorded actions, provider-private reasoning or uncaptured remote state.',
  'Task-authored records are evidence; their authenticity before collection is not established by snapshot hashes.',
  'timeline.jsonl is a source catalog; event chronology must be read from the retained source bodies.',
  'File capture covers declared task locations. Files outside the task working directory and explicit file-check paths may not be retained; a missing export is not proof of file absence.',
];
