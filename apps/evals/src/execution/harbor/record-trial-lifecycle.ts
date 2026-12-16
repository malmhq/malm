import { type JsonValue } from '@malm/contracts';
import { type TrialRecord } from '@malm/eval-contracts';
import { readTrialRecords, saveTrialRecord } from '../../storage/trial-storage.ts';
import {
  harborLifecycleEventSchema,
  type trialCancelledSchema,
  type trialFinishedSchema,
  type trialStartedSchema,
} from './schemas/trial-lifecycle-event.schema.ts';
import type { z } from 'zod';

type StartedEvent = z.infer<typeof trialStartedSchema>;
type EndedEvent = z.infer<typeof trialCancelledSchema> | z.infer<typeof trialFinishedSchema>;

type LifecycleSelection = {
  selectedTrialIds?: string[] | undefined;
  agentIndexes?: number[] | undefined;
};

const matchesQueuedTrial = (
  entry: TrialRecord,
  event: StartedEvent,
  { selectedTrialIds, agentIndexes }: LifecycleSelection,
): boolean =>
  entry.status === 'queued' &&
  entry.trial_id === event.trial_id &&
  entry.attempt === event.attempt &&
  entry.scenario_id === event.scenario_id &&
  (agentIndexes
    ? entry.coding_agent_index === agentIndexes[event.coding_agent_index]
    : selectedTrialIds
      ? event.coding_agent_index === 0
      : entry.coding_agent_index === event.coding_agent_index);

const startTrial = (
  trials: TrialRecord[],
  event: StartedEvent,
  selection: LifecycleSelection,
): TrialRecord => {
  const trial = trials.find((entry) => matchesQueuedTrial(entry, event, selection));
  if (!trial) {
    throw new Error(
      'The runtime started a trial that has no matching queued scenario/agent. Check the saved run configuration and launcher; do not interpret this run as complete.',
    );
  }
  trial.status = 'running';
  trial.started_at = event.timestamp;
  trial.harbor_trial_id = event.harbor_trial_id;
  trial.harbor_directory = event.harbor_directory;
  return trial;
};

const failureReason = (event: z.infer<typeof trialFinishedSchema>): string =>
  // An install failure inside the sandbox is a setup failure for this
  // trial, with its log; it is never graded as an interface verdict.
  event.setup_failure
    ? `TRIAL_SETUP_FAILED: the interface could not be installed in the sandbox. ${event.setup_failure.log}`
    : 'The runtime recorded an execution exception. Inspect the retained trial result for details; this is not an interface grading verdict.';

const finishTrial = (trial: TrialRecord, event: z.infer<typeof trialFinishedSchema>) => {
  // Harbor can emit END after CANCEL. Retain cancellation while adding
  // final timing/version facts; a cleanup completion is not task success.
  if (trial.status !== 'cancelled') {
    trial.status = event.execution_failed ? 'failed' : 'completed';
    if (event.execution_failed) {
      trial.reason = failureReason(event);
    }
  }
  if (event.observed_coding_agent_version) {
    trial.observed_coding_agent_version = event.observed_coding_agent_version;
  }
};

const endTrial = (
  trial: TrialRecord | undefined,
  event: EndedEvent,
  ended: Set<string>,
): TrialRecord => {
  if (!trial) {
    throw new Error(
      'The runtime reported a trial outcome before its start event. Preserve the evidence; this trial cannot be associated with a scheduled trial reliably.',
    );
  }
  if (trial.status !== 'running' && trial.status !== 'cancelled') {
    throw new Error(
      'The runtime reported another outcome for a finished trial. Preserve the evidence; the lifecycle stream is inconsistent.',
    );
  }
  trial.finished_at = event.timestamp;
  if (event.event === 'trial_cancelled') {
    trial.status = 'cancelled';
    trial.reason = 'Trial execution was cancelled.';
    return trial;
  }
  ended.add(event.harbor_trial_id);
  finishTrial(trial, event);
  return trial;
};

/** The acknowledgement follows the durable trial record and any requested grade. */
export const createTrialLifecycleRecorder = async (
  directory: string,
  options: LifecycleSelection & {
    onCompleted?: ((trial: TrialRecord) => Promise<void>) | undefined;
  } = {},
) => {
  const { selectedTrialIds, onCompleted } = options;
  const trials = (await readTrialRecords(directory)).filter(
    (trial) => !selectedTrialIds || selectedTrialIds.includes(trial.trial_id),
  );
  const assigned = new Map<string, TrialRecord>();
  const ended = new Set<string>();
  return async (value: JsonValue): Promise<string> => {
    const parsed = harborLifecycleEventSchema.safeParse(value);
    if (!parsed.success) {
      throw new Error(
        'The runtime sent an invalid lifecycle event. Trial status could not be recorded reliably. Preserve the run evidence and check the launcher/event schema versions before retrying.',
      );
    }
    const event = parsed.data;
    if (ended.has(event.harbor_trial_id)) {
      throw new Error(
        'The runtime sent another event after a trial finished. Preserve the run evidence; the lifecycle stream is inconsistent.',
      );
    }
    const existing = assigned.get(event.harbor_trial_id);
    let trial: TrialRecord;
    if (event.event === 'trial_started') {
      if (existing) {
        throw new Error(
          'The runtime reported an already started trial. Preserve this run for diagnosis; trial assignments are inconsistent.',
        );
      }
      trial = startTrial(trials, event, options);
      assigned.set(event.harbor_trial_id, trial);
    } else {
      trial = endTrial(existing, event, ended);
    }
    await saveTrialRecord(directory, trial);
    if (event.event === 'trial_finished' && trial.status === 'completed') {
      await onCompleted?.(trial);
    }
    return trial.trial_id;
  };
};
