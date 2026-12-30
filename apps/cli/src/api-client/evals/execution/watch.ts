import { isErrorCode } from '../../../error-codes.ts';
import { setTimeout } from 'node:timers/promises';
import { CliError } from '../../../errors.ts';
import type { z } from 'zod';
import type { executionSchema } from '@malm/eval-contracts';
import { loadAccount, accountArguments } from '../../account.ts';
import type { accountOptionsSchema } from '../../account.schema.ts';
import { apiClientError } from '../../client.ts';
import { executionReadError, executionStatus, readExecution } from './access.ts';
import { watchOptionsSchema } from './execution.schema.ts';
import { readResults } from '../results/results.ts';

type Execution = z.infer<typeof executionSchema>;
type WatchReason = 'terminal' | 'unknown' | 'timeout' | 'interrupted' | 'action_changed';
type NextAction = { message: string; next_action: { argv: string[]; cwd: string } };

/** An optional outer signal and a callback for every execution read. */
type WatchObserver = {
  signal?: AbortSignal;
  onUpdate?: (execution: Execution) => void;
};

/** What one watch knows so far; the result reads it when the watch ends. */
type WatchState = {
  accountOptions: z.infer<typeof accountOptionsSchema>;
  options: z.infer<typeof watchOptionsSchema>;
  signal: AbortSignal | undefined;
  observation: AbortSignal;
  last: Execution | null;
  expectedRequest: string | undefined;
  continuationOptions: string[];
};

type WatchEnd = {
  reason: WatchReason;
  exitCode: number;
  grading?: string;
  next?: NextAction | undefined;
};

// The API sends no `observation`; the controller's per-trial release counts are the evidence.
const resourceRelease = (execution: Execution) => {
  const status = execution.status_detail;
  if (!status) {
    return execution.observation?.release ?? 'unverified';
  }
  const { verified, not_started, pending_receipt, unreleased, unverified, released_unverified } =
    status.release;
  const released =
    !status.wait &&
    verified + not_started + released_unverified === status.total &&
    pending_receipt + unreleased + unverified === 0;
  if (!released) {
    return 'unverified';
  }
  return released_unverified > 0 ? 'released_unverified' : 'acknowledged';
};

const releasedUnverifiedNote =
  'Harbor released the sandboxes, but the provider could not confirm the delete, so a sandbox may still be running there. Check the provider dashboard for sandboxes created during the run and delete any left over.';

const observationMessage = (reason: WatchReason, grading: string) => {
  if (reason === 'timeout') {
    return 'Observation timed out; execution may still be running. This command did not cancel or resubmit work.';
  }
  if (reason === 'interrupted') {
    return 'Observation interrupted; cloud work was not cancelled.';
  }
  return reason === 'terminal' && grading === 'incomplete'
    ? 'Execution finished with incomplete grading. Read the saved results for details.'
    : 'Observation ended; execution outcome and grade remain separate.';
};

const continuationAction = (state: WatchState, reason: WatchReason) => {
  const finished = reason === 'terminal';
  return {
    argv: [
      'malm',
      ...state.continuationOptions,
      'execution',
      ...(finished
        ? ['results', state.options.execution]
        : [
            'show',
            state.options.execution,
            '--watch',
            ...(state.expectedRequest ? ['--request', state.expectedRequest] : []),
          ]),
    ],
    cwd: process.cwd(),
  };
};

const watchedExecution = (state: WatchState) =>
  state.last && !state.options.details ? executionStatus(state.last) : state.last;

const watchResult = (state: WatchState, end: WatchEnd) => {
  const { last } = state;
  const grading = end.grading ?? 'not_checked';
  const resource_release = last ? resourceRelease(last) : 'unverified';
  const message = end.next?.message ?? observationMessage(end.reason, grading);
  return {
    data: {
      execution: watchedExecution(state),
      observation: {
        reason: end.reason,
        grading,
        resource_release,
        message:
          resource_release === 'released_unverified'
            ? `${message} ${releasedUnverifiedNote}`
            : message,
        next_action: end.next?.next_action ?? continuationAction(state, end.reason),
      },
    },
    exitCode: end.exitCode,
  };
};

// A terminal top-level status can still report cleanup that is explicitly
// pending; keep observing until the acknowledgement clears.
const releasePending = (status: Execution['status_detail']) =>
  (status?.release.pending_receipt ?? 0) > 0;

const cleanupPending = (execution: Execution) => {
  const status = execution.status_detail;
  const waitCode = status?.wait?.code;
  return waitCode === 'awaiting_receipt' || releasePending(status);
};

const completedResult = async (state: WatchState, execution: Execution) => {
  const result = await readResults(
    state.accountOptions,
    { execution: state.options.execution, check: true },
    { signal: state.observation, expectedAction: execution.work_request },
  ).catch((error: unknown) => {
    // Results that are not acknowledged yet (an automatic review is still running): keep observing.
    if (error instanceof CliError && error.code === 'TRIAL_CHECKPOINT_UNAVAILABLE') {
      return null;
    }
    throw error;
  });
  if (!result) {
    return null;
  }
  const { verdict, message, next_action } = result.data;
  return watchResult(state, {
    reason: 'terminal',
    exitCode: result.exitCode,
    grading: verdict,
    next: message && next_action ? { message, next_action } : undefined,
  });
};

/** The terminal result once cleanup and analysis have settled, or null to keep observing. */
const settledResult = async (state: WatchState, execution: Execution) => {
  // Not done until its analysis has ended too; stopping the server earlier strands it.
  if (cleanupPending(execution) || (execution.stage ?? 'done') !== 'done') {
    return null;
  }
  if (execution.status === 'completed') {
    return await completedResult(state, execution);
  }
  // An unknown run can still have its analysis to finish, so it waits for `done` like the others.
  if (execution.status === 'unknown') {
    return watchResult(state, { reason: 'unknown', exitCode: 3 });
  }
  return ['failed', 'cancelled'].includes(execution.status)
    ? watchResult(state, { reason: 'terminal', exitCode: 3 })
    : null;
};

/** Read the execution once; return the result when the watch ends, otherwise null. */
const watchStep = async (
  state: WatchState,
  account: Awaited<ReturnType<typeof loadAccount>>,
  onUpdate: WatchObserver['onUpdate'],
) => {
  const { options } = state;
  const current = await readExecution(account, { execution: options.execution }, state.observation);
  state.expectedRequest ??= current.work_request.request_id;
  if (current.work_request.request_id !== state.expectedRequest) {
    return watchResult(state, { reason: 'action_changed', exitCode: 3 });
  }
  state.last = current;
  onUpdate?.(current);
  return await settledResult(state, current);
};

const abortedResult = (state: WatchState) =>
  watchResult(state, {
    reason: state.signal?.aborted ? 'interrupted' : 'timeout',
    exitCode: state.signal?.aborted ? 130 : 1,
  });

const watchFailure = (state: WatchState, error: unknown) => {
  if (state.observation.aborted) {
    return abortedResult(state);
  }
  if (error instanceof CliError) {
    if (isErrorCode(error.code, 'RESULT_CHANGED')) {
      return watchResult(state, { reason: 'action_changed', exitCode: 3 });
    }
    throw error;
  }
  throw executionReadError(error instanceof Error ? error : new Error());
};

const observationSignal = (signal: AbortSignal | undefined, timeout: number | undefined) =>
  AbortSignal.any([
    ...(signal ? [signal] : []),
    ...(timeout === undefined ? [] : [AbortSignal.timeout(timeout * 1000)]),
  ]);

export const watchExecution = async (
  accountOptions: z.infer<typeof accountOptionsSchema>,
  raw: z.input<typeof watchOptionsSchema>,
  observer: WatchObserver = {},
) => {
  const parsed = watchOptionsSchema.safeParse(raw);
  if (!parsed.success) {
    throw apiClientError(
      'EXECUTION_OPTIONS_INVALID',
      'Select a valid execution ID, a 1–30 second interval and, if supplied, a timer-safe timeout.',
    );
  }
  const options = parsed.data;
  const { signal } = observer;
  const observation = observationSignal(signal, options.timeout);
  const state: WatchState = {
    accountOptions,
    options,
    signal,
    observation,
    last: null,
    expectedRequest: options.request,
    continuationOptions: accountOptions.apiOrigin
      ? ['--api-origin', accountOptions.apiOrigin, '--profile', accountOptions.profile]
      : ['--profile', accountOptions.profile],
  };
  try {
    const account = await loadAccount(accountOptions, observation);
    state.continuationOptions = accountArguments(account);
    for (;;) {
      observation.throwIfAborted();
      const result = await watchStep(state, account, observer.onUpdate);
      if (result) {
        return result;
      }
      await setTimeout(options.interval * 1000, undefined, { signal: observation });
    }
  } catch (error) {
    return watchFailure(state, error);
  }
};
