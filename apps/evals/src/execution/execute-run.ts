import { join, relative } from 'node:path';
import { v4 as randomUUID } from 'uuid';
import type {
  ControllerAgentActivity,
  EvalConfig,
  PlanAuth,
  ProviderSandboxSettings,
  ExecutionError,
  TrialRecord,
  taskEnforcementSchema,
} from '@malm/eval-contracts';
import { prepareExecutionEnvironment } from './assigned/environment.ts';
import type { createEvalExecution, EvalExecutionRecord } from '../storage/execution-storage.ts';
import { pinRedactionValues } from '../storage/io/redaction.ts';
import { saveTrialRecord } from '../storage/trial-storage.ts';
import { getExecutionTrials } from './enumerate-trials.ts';
import { writeJobConfig } from './harbor/write-job-config.ts';
import { writeScenarioTasks } from './harbor/write-scenario-tasks.ts';
import { launchHarbor } from './harbor/launch-harbor.ts';
import { readHarborTrajectory } from '../evidence/harbor/read-harbor-evidence.ts';
import { harborEvidenceLayout } from '../evidence/harbor/evidence-layout.ts';
import { gradeIndependentTrial } from '../grading/independent/grade-independent-trial.ts';
import type { ResultArtifacts } from '../results/write-result-artifacts.ts';
import { describeExecutionError, evalErrors, EvaluationError, RuntimeExitError } from './errors.ts';
import type { ExecutionProgress } from './execute.schema.ts';
import { assignedAttempts, executionConcurrency } from './assigned/work.ts';
import { createAutomaticReviewCoordinator } from '../review/automatic/coordinate-run.ts';
import { setupEnvironmentNames } from '../preparation/install/install-plan.ts';
import type { TrialModelCredential } from './assigned/assignment.schema.ts';
import type { z } from 'zod';
import { dockerSandboxProvider, type JsonValue, InvariantError } from '@malm/contracts';
import {
  finalizeExecution,
  persistExecution,
  recordFinalizationFailure,
} from './execute-finalize.ts';
import { executionFailures } from './errors.catalogue.ts';
export type { ExecutionProgress } from './execute.schema.ts';

type ExecutionStatus = 'completed' | 'failed' | 'cancelled';
type ExecutionStage = 'initialization' | 'task-preparation' | 'execution';

export type ExecuteOptions = {
  signal?: AbortSignal;
  onProgress?: ExecutionProgress;
  environment?: Record<string, string>;
  attempts?: TrialRecord[];
  effectiveConcurrency?: number;
  modelCredentials?: TrialModelCredential[];
  mcpForwardingUrl?: string;
  taskEnforcement?: z.infer<typeof taskEnforcementSchema>;
  /** A Harbor sandbox provider whose proxy holds the model key. */
  provider?: ProviderSandboxSettings;
  /** The plan logins every trial sandbox receives, from the controller's private copies. */
  planLogins?: { plan: PlanAuth; file: string }[];
  onAgentActivity?: (event: ControllerAgentActivity) => void;
  onTrialStart?: (value: JsonValue) => Promise<JsonValue>;
  /** A provider reports the sandbox it created, so the controller can grant it. */
  onTrialSandbox?: (value: JsonValue) => Promise<JsonValue>;
  onTrialCompleted?: (trial: TrialRecord) => Promise<void>;
};

export type ExecutionState = {
  evaluationDirectory: string;
  config: EvalConfig;
  execution: Awaited<ReturnType<typeof createEvalExecution>>;
  options: ExecuteOptions;
  concurrency: number;
  scheduled: TrialRecord[];
  status: ExecutionStatus;
  stage: ExecutionStage;
  failure: ExecutionError | undefined;
  harborLaunched: boolean;
  runtimeExited: boolean;
  graded: Set<string>;
  gradeQueue: Promise<void>;
  secrets: string[];
  secondaryErrors: ExecutionError[];
  review: ReturnType<typeof createAutomaticReviewCoordinator> | undefined;
  prepared: Awaited<ReturnType<typeof prepareExecutionEnvironment>> | undefined;
  progress: (stage: Parameters<ExecutionProgress>[0]) => void;
  checkCancellation: () => void;
};

const createExecutionState = ({
  evaluationDirectory,
  config,
  execution,
  options,
}: {
  evaluationDirectory: string;
  config: EvalConfig;
  execution: ExecutionState['execution'];
  options: ExecuteOptions;
}): ExecutionState => {
  const run: ExecutionState = {
    evaluationDirectory,
    config,
    execution,
    options,
    concurrency: executionConcurrency(config.settings.concurrency, options.effectiveConcurrency),
    scheduled: options.attempts
      ? assignedAttempts(execution.record, options.attempts)
      : getExecutionTrials(execution.record),
    status: 'failed',
    stage: 'initialization',
    failure: undefined,
    harborLaunched: false,
    runtimeExited: false,
    graded: new Set<string>(),
    gradeQueue: Promise.resolve(),
    secrets: [],
    secondaryErrors: [],
    review: undefined,
    prepared: undefined,
    // Presentation is not allowed to interrupt record finalization.
    progress: (stage) => {
      try {
        options.onProgress?.(stage);
      } catch {
        /* The caller owns presentation errors. */
      }
    },
    checkCancellation: () => {
      if (options.signal?.aborted) {
        throw new EvaluationError(evalErrors.cancelled(run.stage, execution.record.execution_id));
      }
    },
  };
  return run;
};

/** Prepare the execution environment, pin its secrets and save every scheduled trial. */
const prepareExecution = async (run: ExecutionState) => {
  const { evaluationDirectory, config, execution, options } = run;
  const prepared = await prepareExecutionEnvironment(evaluationDirectory, config, {
    attempts: run.scheduled,
    assigned: options.environment,
    modelCredentials: options.modelCredentials,
    planLogins: options.planLogins,
  });
  run.prepared = prepared;
  run.secrets = prepared.secrets;
  await pinRedactionValues(execution.directory, execution.record, run.secrets);
  // Settle every initializer before finalization can write terminal trial records.
  const writes = await Promise.allSettled(
    run.scheduled.map((trial) => saveTrialRecord(execution.directory, trial)),
  );
  const rejected = writes.find((result) => result.status === 'rejected');
  if (rejected?.status === 'rejected') {
    throw rejected.reason;
  }
  run.checkCancellation();
  return prepared;
};

const jobConfigOptions = (options: ExecuteOptions) => ({
  ...(options.modelCredentials ? { modelCredentials: options.modelCredentials } : {}),
  ...(options.taskEnforcement ? { taskEnforcement: options.taskEnforcement } : {}),
  ...(options.provider ? { provider: options.provider } : {}),
  ...(options.planLogins ? { planLogins: options.planLogins } : {}),
  ...(options.mcpForwardingUrl ? { mcpForwardingUrl: options.mcpForwardingUrl } : {}),
});

/** Write the scenario tasks and the Harbor job config for the prepared environment. */
const writeExecutionJob = async (run: ExecutionState) => {
  const { evaluationDirectory, config, execution, options } = run;
  const candidate = execution.record.candidate;
  run.stage = 'task-preparation';
  run.progress('writing-job');
  const executionDirectory = join(execution.directory, 'execution', randomUUID());
  const providerSandbox =
    options.provider !== undefined && options.provider.provider !== dockerSandboxProvider;
  const taskDirectories = await writeScenarioTasks({
    directory: executionDirectory,
    evaluationDirectory,
    preparationEvidenceDirectory: join(execution.directory, 'evidence', 'preparation'),
    config,
    candidate,
    provider: providerSandbox,
    ...(providerSandbox
      ? {
          environmentNames: setupEnvironmentNames(
            config,
            options.modelCredentials?.map((binding) => binding.credential_env) ?? [],
          ),
        }
      : {}),
  });
  run.checkCancellation();
  await writeJobConfig({
    directory: executionDirectory,
    workspaceDirectory: execution.directory,
    attempts: run.scheduled,
    concurrency: run.concurrency,
    ...jobConfigOptions(options),
    evidenceDirectory: execution.record.harbor_directory,
    executionId: execution.record.execution_id,
    config,
    candidate,
    taskDirectories,
  });
  run.checkCancellation();
  return { executionDirectory };
};

/** Harbor's task handoff follows its awaited native download. */
const captureTrialEvidence = async (execution: ExecutionState['execution'], trial: TrialRecord) => {
  if (!trial.harbor_directory) {
    throw new EvaluationError(executionFailures.nativeTaskEvidenceUnacknowledged);
  }
  const trajectory = await readHarborTrajectory(
    execution.directory,
    join(
      relative(execution.directory, trial.harbor_directory),
      harborEvidenceLayout.taskTrajectory,
    ),
  );
  if (trajectory.status !== 'available') {
    throw new EvaluationError(executionFailures.nativeTaskHistoryIncomplete);
  }
};

/**
 * Harbor emits END after saving native results. Keep completed evidence even if a
 * later trial interrupts the shared runtime.
 */
const queueTrialCompletion = (run: ExecutionState, trial: TrialRecord) => {
  run.gradeQueue = run.gradeQueue.then(async () => {
    try {
      await gradeIndependentTrial(run.execution.directory, run.execution.record, trial);
      run.graded.add(trial.trial_id);
    } catch {
      // The existing finalization pass retries from the same saved evidence.
      return;
    }
    await run.options.onTrialCompleted?.(trial);
  });
  return run.gradeQueue;
};

/** Open the automatic review coordinator and run Harbor to its exit. */
const startHarbor = async (
  run: ExecutionState,
  { executionDirectory }: { executionDirectory: string },
) => {
  const prepared = run.prepared;
  if (!prepared) {
    throw new InvariantError('Execution job requires a prepared environment.');
  }
  const { execution, options } = run;
  run.stage = 'execution';
  run.progress('running');
  const executionEnvironment = {
    ...prepared.hostEnvironment,
    ...prepared.configuredEnvironment,
    ...prepared.environment,
  };
  run.review = createAutomaticReviewCoordinator({
    run: execution,
    concurrency: run.concurrency,
    secrets: run.secrets,
    ...(options.onAgentActivity ? { onAgentActivity: options.onAgentActivity } : {}),
    environment: executionEnvironment,
    capture: (trial: TrialRecord) => captureTrialEvidence(execution, trial),
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const review = run.review;
  run.harborLaunched = true;
  run.status = await launchHarbor({
    directory: executionDirectory,
    workspaceDirectory: execution.directory,
    environment: {
      ...prepared.hostEnvironment,
      ...prepared.environment,
    },
    redactValues: run.secrets,
    handleRequest: review.handleRequest,
    cancelRequests: review.stop,
    ...(options.onTrialStart ? { onTrialStart: options.onTrialStart } : {}),
    ...(options.onTrialSandbox ? { onTrialSandbox: options.onTrialSandbox } : {}),
    onTrialCompleted: (trial: TrialRecord) => queueTrialCompletion(run, trial),
    signal: review.signal,
  });
  if (review.failure) {
    throw review.failure;
  }
};

/** A thrown launch is a failed or cancelled run; a mere runtime exit keeps its reviews. */
const handleLaunchFailure = (run: ExecutionState, error: unknown) => {
  run.runtimeExited = error instanceof RuntimeExitError;
  run.status = run.options.signal?.aborted ? 'cancelled' : 'failed';
  const fallback = evalErrors.executionFailed(
    run.stage,
    run.execution.record.execution_id,
    run.execution.directory,
  );
  run.failure = error instanceof Error ? describeExecutionError(error, fallback) : fallback;
  // A runtime that merely exited badly keeps its reviews running; settle still
  // fails the run if model admissions were left unreleased.
  if (!run.runtimeExited) {
    run.review?.stop(new Error(run.failure.message));
  }
};

/** Execute only the scheduled records; keep the full saved execution configuration intact. */
export const executeEvaluation = async (input: {
  evaluationDirectory: string;
  config: EvalConfig;
  execution: Awaited<ReturnType<typeof createEvalExecution>>;
  options: ExecuteOptions;
}): Promise<EvalExecutionRecord & ResultArtifacts> => {
  const run = createExecutionState(input);
  run.progress('starting');
  try {
    await prepareExecution(run);
    await startHarbor(run, await writeExecutionJob(run));
  } catch (error) {
    handleLaunchFailure(run, error);
  }
  try {
    await finalizeExecution(run);
  } catch (error) {
    recordFinalizationFailure(run, error);
  }
  return persistExecution(run);
};
