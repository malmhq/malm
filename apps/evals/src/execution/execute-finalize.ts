import type { EvalExecutionRecord } from '../storage/execution-storage.ts';
import { finishEvalExecution } from '../storage/execution-storage.ts';
import { gradeSavedTrial } from '../grading/grade-saved-trial.ts';
import { writeResultArtifacts, type ResultArtifacts } from '../results/write-result-artifacts.ts';
import { finalizeTrials } from './finalize-trials.ts';
import { selectPlanInterruptionFailure } from './plan-interruption-failure.ts';
import { describeExecutionError, evalErrors, EvaluationError } from './errors.ts';
import type { ExecutionState } from './execute-run.ts';

/** No trial record failed and every saved trial completed. */
const everyTrialCompleted = (finalized: Awaited<ReturnType<typeof finalizeTrials>>) =>
  finalized.errors.length === 0 &&
  finalized.trials.length > 0 &&
  finalized.trials.every((trial) => trial.status === 'completed');

/** The runtime exited badly on its own, before the caller cancelled or a review failed. */
const runtimeEndedUnasked = (run: ExecutionState) =>
  run.status === 'failed' &&
  run.runtimeExited &&
  !run.review?.failure &&
  !run.options.signal?.aborted;

/** Keep a run whose runtime exited badly only after every trial completed and was saved. */
const keepCompletedExecution = (
  run: ExecutionState,
  finalized: Awaited<ReturnType<typeof finalizeTrials>>,
) => {
  if (!runtimeEndedUnasked(run) || !everyTrialCompleted(finalized)) {
    return;
  }
  process.stderr.write(
    'runtime warning: the runtime exited unsuccessfully after every trial completed; trial outcomes were kept.\n',
  );
  run.status = 'completed';
  run.failure = undefined;
};

const failIncompleteExecution = (
  run: ExecutionState,
  finalized: Awaited<ReturnType<typeof finalizeTrials>>,
) => {
  const incomplete =
    finalized.errors.length > 0 || finalized.trials.some((trial) => trial.status !== 'completed');
  if (run.status !== 'completed' || !incomplete) {
    return;
  }
  run.status = 'failed';
  run.failure = evalErrors.trialOutcomeIncomplete(
    run.execution.record.execution_id,
    run.execution.directory,
  );
};

/** Grade every finalized trial Harbor did not already grade. */
const gradeRemainingTrials = async (
  run: ExecutionState,
  finalized: Awaited<ReturnType<typeof finalizeTrials>>,
) => {
  run.progress('grading');
  run.execution.record.grading_errors ??= [];
  for (const trial of finalized.trials) {
    if (run.graded.has(trial.trial_id)) {
      continue;
    }
    try {
      await gradeSavedTrial(run.execution.directory, trial.trial_id);
    } catch {
      run.execution.record.grading_errors.push(
        `Grade for ${trial.trial_id} could not be saved. Preserve the evidence, check storage permissions, and retry offline grading after correcting the problem. This is not an interface failure.`,
      );
    }
  }
};

/** Settle reviews and trials, then keep or replace the run's outcome and finish grading. */
export const finalizeExecution = async (run: ExecutionState) => {
  const { execution } = run;
  execution.record.grading_errors ??= [];
  if (run.review) {
    execution.record.grading_errors.push(...(await run.review.settle()));
    run.status = run.review.failure ? 'failed' : run.status;
  }
  const finalized = await finalizeTrials(execution.directory, run.scheduled, {
    status: run.status,
    harborLaunched: run.harborLaunched,
  });
  run.secondaryErrors.push(...finalized.errors);
  keepCompletedExecution(run, finalized);
  failIncompleteExecution(run, finalized);
  // A plan interruption replaces only an incomplete-trial failure, never a
  // thrown Harbor/Docker failure.
  const interruption = await selectPlanInterruptionFailure({
    directory: execution.directory,
    config: run.config,
    failure: run.failure,
    trials: finalized.trials,
    reviewFailed: Boolean(run.review?.failure),
  });
  run.failure = interruption.failure;
  if (interruption.replaced) {
    run.secondaryErrors.push(interruption.replaced);
  }
  await gradeRemainingTrials(run, finalized);
};

/** A finalization failure is secondary: the launch outcome still stands. */
export const recordFinalizationFailure = (run: ExecutionState, error: unknown) => {
  const fallback = evalErrors.finalizationFailed(
    run.execution.record.execution_id,
    run.execution.directory,
  );
  run.secondaryErrors.push(
    error instanceof Error ? describeExecutionError(error, fallback) : fallback,
  );
  if (run.status === 'completed') {
    run.status = 'failed';
  }
};

/** Save the terminal status and publish result artifacts. */
export const persistExecution = async (
  run: ExecutionState,
): Promise<EvalExecutionRecord & ResultArtifacts> => {
  const { execution } = run;
  execution.record.finalization_errors = [
    ...(execution.record.finalization_errors ?? []),
    ...run.secondaryErrors,
  ];
  let saved: EvalExecutionRecord;
  try {
    saved = await finishEvalExecution(execution.directory, execution.record, {
      status: run.status,
      ...(run.failure ? { failure: run.failure } : {}),
    });
  } catch (error) {
    const fallback = evalErrors.executionStatusWriteFailed(
      execution.record.execution_id,
      execution.directory,
    );
    throw new EvaluationError(
      error instanceof Error ? describeExecutionError(error, fallback) : fallback,
      {
        originalFailure: run.failure,
        secondaryErrors: run.secondaryErrors,
        cancelled: run.status === 'cancelled',
      },
    );
  }
  const artifacts = await writeResultArtifacts(saved.evaluation_id, saved.execution_id, {
    executionDirectory: execution.directory,
    secrets: run.secrets,
  });
  run.progress(run.status);
  return { ...saved, ...artifacts };
};
