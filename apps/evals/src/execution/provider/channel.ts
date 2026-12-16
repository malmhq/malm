import type { Writable } from 'node:stream';
import { v4 as randomUUID } from 'uuid';
import { parseJson } from '@malm/contracts';
import {
  controllerProviderRuntimeReplySchema,
  controllerProviderTrialCompletedSchema,
  controllerProviderTrialStartSchema,
  providerSandboxReportSchema,
} from '@malm/eval-contracts';
import type {
  ControllerProviderRuntimeReply,
  ControllerProviderRuntimeRequest,
  ControllerScope,
  TrialRecord,
} from '@malm/eval-contracts';
import type { JsonValue } from '@malm/contracts';
import { trialSandboxSchema } from '../harbor/schemas/trial-lifecycle-event.schema.ts';
import { EvaluationError } from '../errors.ts';
import { executionFailures } from '../errors.catalogue.ts';

type Transport = {
  replies: AsyncIterator<string>;
  output: Writable;
  close: () => void;
  requestPrefix?: string;
};

type Waiter = {
  resolve: (value: ControllerProviderRuntimeReply) => void;
  reject: (error: Error) => void;
};

type ChannelState = {
  transport: Transport;
  pending: Map<string, Waiter>;
  lifecycle: { closing: boolean };
  cancellation: AbortController;
};

// A coded failure keeps its own code; anything else becomes the generic launch failure.
const launchFailure = (error: unknown) =>
  error instanceof EvaluationError
    ? error
    : new Error('Controller channel failed; launch was not acknowledged.');

/** Read controller replies until the channel closes, failing the launch if it breaks. */
const consumeReplies = async ({ transport, pending, lifecycle, cancellation }: ChannelState) => {
  try {
    for (
      let next = await transport.replies.next();
      !next.done;
      next = await transport.replies.next()
    ) {
      const line = next.value;
      if (Buffer.byteLength(line) > 65536) {
        throw new EvaluationError(executionFailures.controllerReplyOversized);
      }
      const reply = controllerProviderRuntimeReplySchema.parse(parseJson(line));
      const waiter = pending.get(reply.request_id);
      if (!waiter) {
        throw new EvaluationError(executionFailures.controllerReplyUnmatched);
      }
      pending.delete(reply.request_id);
      waiter.resolve(reply);
    }
    if (!lifecycle.closing) {
      throw new EvaluationError(executionFailures.controllerChannelClosed);
    }
  } catch (error) {
    const failure = launchFailure(error);
    for (const waiter of pending.values()) {
      waiter.reject(failure);
    }
    pending.clear();
    if (!lifecycle.closing) {
      cancellation.abort();
    }
    transport.close();
  }
};

/** Send one runtime request and wait for the controller's matching reply. */
const sendRequest = (
  { transport, pending, cancellation }: ChannelState,
  requestId: string,
  request: object,
) =>
  new Promise<ControllerProviderRuntimeReply>((resolve, reject) => {
    if (transport.output.destroyed || cancellation.signal.aborted) {
      reject(new Error('Controller channel is unavailable.'));
      return;
    }
    pending.set(requestId, { resolve, reject });
    transport.output.write(
      (transport.requestPrefix ?? '') + JSON.stringify(request) + '\n',
      (error) => {
        if (error) {
          pending.delete(requestId);
          reject(error);
        }
      },
    );
  });

/**
 * The provider runtime's controller channel: it reports the sandbox Harbor created and
 * its outcome. There is no placement to receive: the controller records what Harbor made.
 */
export const providerChannel = (
  transport: Transport,
  cancellation: AbortController,
  scope: ControllerScope,
) => {
  const waiting = { closing: false };
  const pending = new Map<string, Waiter>();
  const state: ChannelState = { transport, pending, lifecycle: waiting, cancellation };
  const abort = () => {
    transport.close();
  };
  cancellation.signal.addEventListener('abort', abort, { once: true });
  if (cancellation.signal.aborted) {
    abort();
  }
  const consume = consumeReplies(state);
  return {
    sandbox: async (value: JsonValue): Promise<JsonValue> => {
      const event = trialSandboxSchema.parse(value);
      if (event.trial_id !== scope.trial_id || event.attempt !== scope.attempt) {
        throw new EvaluationError(executionFailures.sandboxOutsideControllerScope);
      }
      const request = controllerProviderTrialStartSchema.parse({
        protocol: 'controller_provider_v1',
        request_id: randomUUID(),
        event: 'trial_start',
        trial_id: event.trial_id,
        attempt: event.attempt,
        harbor_trial_id: event.harbor_trial_id,
        harbor_directory: event.harbor_directory,
        sandbox: providerSandboxReportSchema.parse(event.sandbox),
      });
      const reply = await sendRequest(state, request.request_id, request);
      // A denial travels back to the launcher, which fails the trial so Harbor
      // deletes the sandbox it created; the controller never runs it ungranted.
      return { status: reply.status };
    },
    complete: async (
      trial: TrialRecord,
      resources: Extract<
        ControllerProviderRuntimeRequest,
        { event: 'trial_completed' }
      >['resources'],
    ) => {
      if (trial.trial_id !== scope.trial_id || trial.attempt !== scope.attempt) {
        throw new EvaluationError(executionFailures.trialOutsideControllerScope);
      }
      const completed = controllerProviderTrialCompletedSchema.parse({
        protocol: 'controller_provider_v1',
        request_id: randomUUID(),
        event: 'trial_completed',
        trial_id: trial.trial_id,
        attempt: trial.attempt,
        harbor_trial_id: trial.harbor_trial_id,
        resources,
      });
      const reply = await sendRequest(state, completed.request_id, completed);

      if (reply.status !== 'recorded') {
        throw new EvaluationError(executionFailures.trialNotRecorded);
      }
    },
    close: async () => {
      waiting.closing = true;
      cancellation.signal.removeEventListener('abort', abort);
      transport.close();
      await consume;
    },
  };
};
