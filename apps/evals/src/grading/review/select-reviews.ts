import type { TrialRecord } from '@malm/eval-contracts';
import { findEvalExecution } from '../../storage/execution-storage.ts';
import { readTrialRecords } from '../../storage/trial-storage.ts';
import type { ReviewSelectionOptions } from './review-options.schema.ts';
import { selectReviewers } from './reviewer-policy.ts';

/** Keep the requested trials, rejecting duplicates and unknown ids; no request keeps all. */
const selectTrials = (allTrials: TrialRecord[], ids: string[] | undefined) => {
  if (ids && new Set(ids).size !== ids.length) {
    throw new Error('Select each saved trial only once.');
  }
  for (const id of ids ?? []) {
    if (!allTrials.some((trial) => trial.trial_id === id)) {
      throw new Error(`Trial ${id} is not recorded in this execution.`);
    }
  }
  return allTrials.filter((trial) => !ids || ids.includes(trial.trial_id));
};

/** Resolve saved expectations and bounded reviewer chains without starting work. */
export const selectSavedReviews = async (
  executionId: string,
  options: ReviewSelectionOptions = {},
) => {
  const execution = await findEvalExecution(executionId);
  if (execution.record.status === 'running') {
    throw new Error('Wait until the saved execution has finalized before reviewing its evidence.');
  }
  const config = options.config ?? {
    ...execution.record.config,
    ...execution.record.reviewer_config,
  };
  const trials = selectTrials(await readTrialRecords(execution.directory), options.trials);
  const reviews = trials.flatMap((trial) => {
    if (
      trial.execution_id !== execution.record.execution_id ||
      trial.status === 'queued' ||
      trial.status === 'running'
    ) {
      throw new Error(`Trial ${trial.trial_id} is active or belongs to another execution.`);
    }
    const scenario = execution.record.config.scenarios.find(
      (item) => item.id === trial.scenario_id,
    );
    if (!scenario) {
      throw new Error(`The saved scenario for ${trial.trial_id} is missing.`);
    }
    const task = execution.record.config.agents.trials[trial.coding_agent_index];
    if (!task) {
      throw new Error(`The saved task agent for ${trial.trial_id} is missing.`);
    }
    const reviewers = selectReviewers(config, task, options);
    return (scenario.expectations ?? [])
      .filter((expectation) => !options.expectation || expectation.id === options.expectation)
      .map((expectation) => ({ trial, expectation, reviewers }));
  });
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
