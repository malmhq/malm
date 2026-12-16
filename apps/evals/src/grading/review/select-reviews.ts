import { EvaluationError } from '../../execution/errors.ts';
import { gradingErrors } from '../errors.ts';
import type { TrialRecord } from '@malm/eval-contracts';
import { findEvalExecution } from '../../storage/execution-storage.ts';
import { readTrialRecords } from '../../storage/trial-storage.ts';
import type { ReviewSelectionOptions } from './review-options.schema.ts';
import { selectReviewers } from './reviewer-policy.ts';

/** Keep the requested trials, rejecting duplicates and unknown ids; no request keeps all. */
const selectTrials = (allTrials: TrialRecord[], ids: string[] | undefined) => {
  if (ids && new Set(ids).size !== ids.length) {
    throw new EvaluationError(gradingErrors.trialSelectedTwice());
  }
  for (const id of ids ?? []) {
    if (!allTrials.some((trial) => trial.trial_id === id)) {
      throw new EvaluationError(gradingErrors.trialNotInExecution(id));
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
    throw new EvaluationError(gradingErrors.executionNotFinalized());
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
      throw new EvaluationError(gradingErrors.trialActiveOrOtherExecution(trial.trial_id));
    }
    const scenario = execution.record.config.scenarios.find(
      (item) => item.id === trial.scenario_id,
    );
    if (!scenario) {
      throw new EvaluationError(gradingErrors.savedScenarioMissingForTrial(trial.trial_id));
    }
    const task = execution.record.config.agents.trials[trial.coding_agent_index];
    if (!task) {
      throw new EvaluationError(gradingErrors.savedTaskAgentMissing(trial.trial_id));
    }
    const reviewers = selectReviewers(config, task, options);
    return (scenario.expectations ?? [])
      .filter((expectation) => !options.expectation || expectation.id === options.expectation)
      .map((expectation) => ({ trial, expectation, reviewers }));
  });
  if (!reviews.length) {
    throw new EvaluationError(gradingErrors.noExpectationsMatch());
  }
  return {
    ...execution,
    config: { ...config, env: { ...execution.record.config.env, ...config.env } },
    reviews,
    concurrency: config.settings.concurrency,
  };
};
