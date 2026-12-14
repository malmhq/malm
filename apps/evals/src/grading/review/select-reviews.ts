import { findEvalRun } from '../../storage/execution-storage.ts';
import { readTrialRecords } from '../../storage/trial-storage.ts';
import type { ReviewSelectionOptions } from './review-options.schema.ts';
import { selectReviewers } from './reviewer-policy.ts';

type Execution = Awaited<ReturnType<typeof findEvalRun>>['record'];
type Trial = Awaited<ReturnType<typeof readTrialRecords>>[number];

const selectTrials = (allTrials: Trial[], selected: string[] | undefined) => {
  if (selected && new Set(selected).size !== selected.length) {
    throw new Error('Select each saved trial only once.');
  }
  for (const id of selected ?? []) {
    if (!allTrials.some((trial) => trial.trial_id === id)) {
      throw new Error(`Trial ${id} is not recorded in this execution.`);
    }
  }
  return allTrials.filter((trial) => !selected || selected.includes(trial.trial_id));
};

const reviewsForTrial = (
  record: Execution,
  trial: Trial,
  selection: { agents: Execution['config']['agents']; options: ReviewSelectionOptions },
) => {
  const { agents, options } = selection;
  if (
    trial.execution_id !== record.execution_id ||
    trial.status === 'queued' ||
    trial.status === 'running'
  ) {
    throw new Error(`Trial ${trial.trial_id} is active or belongs to another execution.`);
  }
  const scenario = record.config.scenarios.find((item) => item.id === trial.scenario_id);
  if (!scenario) {
    throw new Error(`The saved scenario for ${trial.trial_id} is missing.`);
  }
  const task = record.config.agents[trial.coding_agent_index];
  if (!task) {
    throw new Error(`The saved task agent for ${trial.trial_id} is missing.`);
  }
  const reviewers = selectReviewers(agents, task, options);
  return (scenario.expectations ?? [])
    .filter((expectation) => !options.expectation || expectation.id === options.expectation)
    .map((expectation) => ({ trial, expectation, reviewers }));
};

/** Resolve saved expectations and bounded reviewer chains without starting work. */
export const selectSavedReviews = async (
  executionId: string,
  options: ReviewSelectionOptions = {},
) => {
  const execution = await findEvalRun(executionId);
  if (execution.record.status === 'running') {
    throw new Error('Wait until the saved execution has finalized before reviewing its evidence.');
  }
  const config = options.config ?? {
    ...execution.record.config,
    ...execution.record.reviewer_config,
  };
  const trials = selectTrials(await readTrialRecords(execution.directory), options.trials);
  const reviews = trials.flatMap((trial) =>
    reviewsForTrial(execution.record, trial, { agents: config.agents, options }),
  );
  if (!reviews.length) {
    throw new Error('No saved review expectations match this selection.');
  }
  return {
    ...execution,
    config: { ...config, env: { ...execution.record.config.env, ...config.env } },
    reviews,
    concurrency: config.settings.concurrency,
  };
};
