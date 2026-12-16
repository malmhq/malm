import { EvaluationError } from '../../execution/errors.ts';
import { reviewErrors } from '../errors.ts';
import { InvariantError } from '@malm/contracts';
import type { JsonValue } from '@malm/contracts';
import type { ControllerAgentActivity, TrialRecord } from '@malm/eval-contracts';
import type { EvalExecutionRecord } from '../../storage/execution-storage.ts';
import { readTrialRecords } from '../../storage/trial-storage.ts';
import { createPhaseAdmission } from './phase-admission.ts';
import { hostRequestSchema, type HostRequest, type ModelAdmission } from './host-request.schema.ts';
import { createTaskReviewQueue } from './task-reviews.ts';

const currentTrial = async (directory: string, execution: string) => {
  const trial = (await readTrialRecords(directory)).find(
    (entry) => entry.harbor_trial_id === execution,
  );
  if (!trial) {
    throw new InvariantError('The handoff has no current trial execution.');
  }
  return trial;
};

type AdmissionState = {
  run: { directory: string; record: EvalExecutionRecord };
  signal: AbortSignal;
  admission: ReturnType<typeof createPhaseAdmission>;
  requests: Map<string, ModelAdmission>;
  phases: Map<string, 'task' | 'debrief'>;
  retired: Map<string, string>;
  observe: (event: ControllerAgentActivity) => void;
};

const admitModel = async (
  state: AdmissionState,
  event: Extract<HostRequest, { event: 'model_admit' }>,
  requestId: string,
): Promise<JsonValue> => {
  const { signal, requests } = state;
  const request: ModelAdmission = {
    trial: event.harbor_trial_id,
    controller: new AbortController(),
    release: undefined,
  };
  requests.set(requestId, request);
  try {
    const trial = await currentTrial(state.run.directory, event.harbor_trial_id);
    const agent = state.run.record.config.agents.trials[trial.coding_agent_index];
    if (!agent) {
      throw new InvariantError('The task agent is missing.');
    }
    const lease = await state.admission.admit(
      agent,
      AbortSignal.any([signal, request.controller.signal]),
    );
    if (request.controller.signal.aborted || signal.aborted) {
      await lease.release();
      throw new EvaluationError(reviewErrors.admissionCancelled());
    }
    request.release = lease.release;
    state.phases.set(requestId, event.phase);
    state.observe({ harbor_trial_id: event.harbor_trial_id, phase: event.phase, active: true });
    return { admission_id: requestId };
  } catch (error) {
    requests.delete(requestId);
    state.retired.set(requestId, event.harbor_trial_id);
    throw error;
  }
};

const releaseModel = async (
  state: AdmissionState,
  event: Extract<HostRequest, { event: 'model_release' | 'model_cancel' }>,
): Promise<JsonValue> => {
  const { requests, phases, retired } = state;
  const request = requests.get(event.admission_id);
  if (
    !request &&
    event.event === 'model_cancel' &&
    retired.get(event.admission_id) === event.harbor_trial_id
  ) {
    return {};
  }
  if (!request || request.trial !== event.harbor_trial_id) {
    throw new InvariantError('The admission does not belong to this execution.');
  }
  request.controller.abort();
  await request.release?.();
  const phase = phases.get(event.admission_id);
  if (phase) {
    state.observe({ harbor_trial_id: event.harbor_trial_id, phase, active: false });
  }
  phases.delete(event.admission_id);
  requests.delete(event.admission_id);
  retired.set(event.admission_id, event.harbor_trial_id);
  return {};
};

/** One coordinator under the caller's run lock; handoffs wait for capture, never for model work. */
export const createAutomaticReviewCoordinator = (input: {
  run: AdmissionState['run'];
  concurrency: number;
  environment: NodeJS.ProcessEnv;
  secrets?: string[];
  signal?: AbortSignal;
  onAgentActivity?: (event: ControllerAgentActivity) => void;
  capture: (trial: TrialRecord) => Promise<void>;
}) => {
  const { run } = input;
  const controller = new AbortController();
  const signal: AbortSignal = input.signal
    ? AbortSignal.any([input.signal, controller.signal])
    : controller.signal;
  const admission = createPhaseAdmission(input.concurrency, signal);
  const requests = new Map<string, ModelAdmission>();
  const phases = new Map<string, 'task' | 'debrief'>();
  const observe = (event: ControllerAgentActivity) => {
    try {
      input.onAgentActivity?.(event);
    } catch {
      /* Monitoring cannot fail model work. */
    }
  };
  const retired = new Map<string, string>();
  let failure: Error | undefined;
  const stop = (error: Error) => {
    failure ??= error;
    admission.stop(error);
    controller.abort(error);
  };
  const taskReviews = createTaskReviewQueue({ ...input, signal });
  const state: AdmissionState = {
    run,
    signal,
    admission,
    requests,
    phases,
    retired,
    observe,
  };
  const handleRequest = async (value: JsonValue, requestId: string): Promise<JsonValue> => {
    const event = hostRequestSchema.parse(value);
    if (event.event === 'model_admit') {
      return admitModel(state, event, requestId);
    }
    if (event.event === 'model_release' || event.event === 'model_cancel') {
      return releaseModel(state, event);
    }
    await taskReviews.ready(event, await currentTrial(run.directory, event.harbor_trial_id));
    return {};
  };
  return {
    signal,
    handleRequest,
    stop,
    get failure() {
      return failure;
    },
    settle: async () => {
      if (requests.size) {
        stop(
          new Error(
            'The runtime ended with unreleased model admissions. Prior work must be stopped and credentials verified before recovery.',
          ),
        );
      }
      for (const request of requests.values()) {
        request.controller.abort();
        await request.release?.();
      }
      requests.clear();
      const errors = await taskReviews.settle();
      return failure ? [...errors, failure.message] : errors;
    },
  };
};
