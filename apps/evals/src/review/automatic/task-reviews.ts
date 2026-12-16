import { InvariantError } from '@malm/contracts';
import { v4 as randomUUID } from 'uuid';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import {
  taskEvidenceHandoffSchema,
  type EvalScenario,
  type TrialRecord,
} from '@malm/eval-contracts';
import type { EvalExecutionRecord } from '../../storage/execution-storage.ts';
import { readTrialRecords } from '../../storage/trial-storage.ts';
import { selectReviewers } from '../../grading/review/reviewer-policy.ts';
import { reviewerSecrets } from '../reviewer-access.ts';
import { createDiagnosticRedactor } from '../../evidence/utils/diagnostic-redactor.ts';
import { captureTaskSnapshot } from './capture-task-snapshot.ts';
import type { HostRequest } from './host-request.schema.ts';
import { saveAutomaticReviewState } from './save-state.ts';
import { freezeIndependentChecks } from '../../grading/independent/freeze-checks.ts';
import { gradeIndependentTrial } from '../../grading/independent/grade-independent-trial.ts';

/** The saved state of one task's automatic reviews. */
type ReviewState = Parameters<typeof saveAutomaticReviewState>[1];

// Keep the cause only once secrets are known, so it can be redacted.
const snapshotError = (error: unknown, redact: ((value: string) => string) | undefined) =>
  `The task snapshot could not be finalized. No reviewer was launched.${
    redact && error instanceof Error ? ` Cause: ${redact(error.message)}` : ''
  }`;

type TaskEvidenceReady = Extract<HostRequest, { event: 'task_evidence_ready' }>;

type TaskReviewInput = {
  run: { directory: string; record: EvalExecutionRecord };
  concurrency: number;
  environment: NodeJS.ProcessEnv;
  secrets?: string[];
  signal: AbortSignal;
  capture: (trial: TrialRecord) => Promise<void>;
};

/** Choose the reviewers for each expectation of the trial's scenario under the saved reviewer config. */
const selectTaskReviews = (input: TaskReviewInput, trial: TrialRecord, scenario: EvalScenario) => {
  const { run } = input;
  const task = run.record.config.agents.trials[trial.coding_agent_index];
  if (!task) {
    throw new InvariantError('The task handoff is incomplete.');
  }
  const config = {
    ...run.record.config,
    ...run.record.reviewer_config,
    env: { ...run.record.config.env, ...run.record.reviewer_config?.env },
  };
  return {
    ...run,
    config,
    concurrency: input.concurrency,
    reviews: (scenario.expectations ?? []).map((expectation) => ({
      trial,
      expectation,
      reviewers: selectReviewers(config, task, {}),
    })),
  };
};

const initialState = (
  selection: ReturnType<typeof selectTaskReviews>,
  event: TaskEvidenceReady,
  trial: TrialRecord,
): ReviewState => ({
  version: 1,
  execution_id: selection.record.execution_id,
  trial_id: trial.trial_id,
  task_execution_id: event.harbor_trial_id,
  policy_version: 'independent-v1',
  advisory: false,
  status: 'capturing',
  task_finished_at: event.timestamp,
  evidence_ready_at: null,
  queued_at: null,
  started_at: null,
  finished_at: null,
  snapshot: null,
  error: null,
  reviews: selection.reviews.map(({ expectation }) => ({
    expectation_id: expectation.id,
    status: 'queued',
    attempt_id: null,
    path: null,
  })),
});

/** Save each state revision in order, then regrade the trial if this task execution is still current. */
const createStatePersister = (input: {
  run: TaskReviewInput['run'];
  path: string;
  state: ReviewState;
  trial: TrialRecord;
  event: TaskEvidenceReady;
}) => {
  const { run, path, state, trial, event } = input;
  let writing = Promise.resolve();
  return () => {
    const copy = structuredClone(state);
    writing = writing.then(async () => {
      await saveAutomaticReviewState(path, copy);
      const current = (await readTrialRecords(run.directory)).find(
        (entry) => entry.trial_id === trial.trial_id,
      );
      if (current?.harbor_trial_id === event.harbor_trial_id) {
        await gradeIndependentTrial(run.directory, run.record, current);
      }
    });
    return writing;
  };
};

/** Drain the task recorder and atomically write the task outcome handoff with any capture gaps. */
const writeTaskOutcome = async (input: {
  capture: TaskReviewInput['capture'];
  executionId: string;
  event: TaskEvidenceReady;
  trial: TrialRecord;
  harborDirectory: string;
}) => {
  const { event, trial } = input;
  const gaps: string[] = [];
  if (event.outcome === 'cancelled') {
    gaps.push('Task execution was cancelled; retained task history is an interrupted prefix.');
  }
  try {
    await input.capture(trial);
  } catch {
    gaps.push('The task recorder did not acknowledge its drain. Capture may be incomplete.');
  }
  const outcome = taskEvidenceHandoffSchema.parse({
    version: 1,
    execution_id: input.executionId,
    trial_id: trial.trial_id,
    task_execution_id: event.harbor_trial_id,
    task_finished_at: event.timestamp,
    outcome: event.outcome,
    capture_gaps: gaps,
    step_result: event.step_result,
  });
  const outcomePath = join(input.harborDirectory, 'steps/task/malm-outcome.json');
  const temporary = `${outcomePath}.${randomUUID()}.pending`;
  await mkdir(join(input.harborDirectory, 'steps/task'), { recursive: true, mode: 0o700 });
  await writeFile(temporary, JSON.stringify(outcome), { flag: 'wx', mode: 0o600 });
  await rename(temporary, outcomePath);
};

const markCancelled = (state: ReviewState) => {
  state.status = 'cancelled';
  state.finished_at = state.evidence_ready_at;
  state.reviews = state.reviews.map((review) => ({ ...review, status: 'cancelled' }));
};

const captureTask = async (
  queue: { input: TaskReviewInput; errors: string[] },
  event: TaskEvidenceReady,
  trial: TrialRecord,
) => {
  const { input, errors } = queue;
  const { run, signal } = input;
  const scenario = run.record.config.scenarios.find((entry) => entry.id === trial.scenario_id);
  if (!scenario || !trial.harbor_directory) {
    throw new InvariantError('The task handoff is incomplete.');
  }
  const selection = selectTaskReviews(input, trial, scenario);
  const state = initialState(selection, event, trial);
  const path = join(
    run.directory,
    'judgments',
    trial.trial_id,
    'executions',
    event.harbor_trial_id,
    'state.json',
  );
  const persist = createStatePersister({ run, path, state, trial, event });
  await persist();
  let redact: ((value: string) => string) | undefined;
  try {
    await writeTaskOutcome({
      capture: input.capture,
      executionId: run.record.execution_id,
      event,
      trial,
      harborDirectory: trial.harbor_directory,
    });
    const secrets = [
      ...(input.secrets ?? []),
      ...(await reviewerSecrets(selection, input.environment)),
    ];
    redact = createDiagnosticRedactor(secrets, 'structured');
    const { snapshot } = await captureTaskSnapshot({
      selection,
      secrets,
      redact,
      signal,
      event,
      trialId: trial.trial_id,
    });
    state.snapshot = {
      path: relative(run.directory, snapshot.directory),
      sha256: snapshot.sha256,
    };
    state.evidence_ready_at = new Date().toISOString();
    if (event.outcome === 'cancelled') {
      markCancelled(state);
      await persist();
      return;
    }
    state.checks = await freezeIndependentChecks({
      directory: run.directory,
      run: run.record,
      trial,
      snapshot,
      outputPath: join(path, '../checks.json'),
      redact,
    });
    state.queued_at = state.evidence_ready_at;
    state.status = 'queued';
    await persist();
    if (!selection.reviews.length) {
      state.status = 'completed';
      state.finished_at = new Date().toISOString();
      await persist();
    }
  } catch (error) {
    state.status = signal.aborted ? 'cancelled' : 'error';
    state.finished_at = new Date().toISOString();
    state.error = snapshotError(error, redact);
    errors.push(`${trial.trial_id}: ${state.error}`);
    await persist();
  }
};

/** Seal each task once and retain all asynchronous review work until the caller drains it. */
export const createTaskReviewQueue = (input: TaskReviewInput) => {
  const errors: string[] = [];
  const handoffs = new Map<string, Promise<void>>();
  return {
    ready: async (event: TaskEvidenceReady, trial: TrialRecord) => {
      let ready = handoffs.get(event.harbor_trial_id);
      if (!ready) {
        ready = captureTask({ input, errors }, event, trial);
        handoffs.set(event.harbor_trial_id, ready);
      }
      await ready;
    },
    settle: async () => {
      const captured = await Promise.allSettled(handoffs.values());
      if (captured.some((entry) => entry.status === 'rejected')) {
        errors.push(
          'Automatic review state could not be persisted; inspect the retained revisions.',
        );
      }
      return errors;
    },
  };
};
