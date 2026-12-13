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
import { trialStartedSchema } from '../harbor/schemas/trial-lifecycle-event.schema.ts';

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
        throw new Error('Controller reply exceeds its allowance.');
      }
      const reply = controllerProviderRuntimeReplySchema.parse(parseJson(line));
      const waiter = pending.get(reply.request_id);
      if (!waiter) {
        throw new Error('Controller reply has no matching runtime request.');
      }
      pending.delete(reply.request_id);
      waiter.resolve(reply);
    }
    if (!lifecycle.closing) {
      throw new Error('Controller channel closed; retain uncertain work.');
    }
  } catch {
    for (const waiter of pending.values()) {
      waiter.reject(new Error('Controller channel failed; launch was not acknowledged.'));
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
    start: async (value: JsonValue): Promise<JsonValue> => {
      const event = trialStartedSchema.parse(value);
      if (event.trial_id !== scope.trial_id || event.attempt !== scope.attempt) {
        throw new Error('Runtime requested a trial outside its controller scope.');
      }
      if (!event.sandbox) {
        throw new Error('The provider sandbox was not reported with its trial start.');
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
      if (reply.status === 'denied') {
        // Harbor must delete the sandbox it already created rather than run it ungranted.
        throw new Error('Controller denied the provider sandbox; the launch is stopping.');
      }
      return null;
    },
    complete: async (
      trial: TrialRecord,
      resources: Extract<
        ControllerProviderRuntimeRequest,
        { event: 'trial_completed' }
      >['resources'],
    ) => {
      if (trial.trial_id !== scope.trial_id || trial.attempt !== scope.attempt) {
        throw new Error('Runtime completed a trial outside its controller scope.');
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
        throw new Error('Controller did not record the completed trial.');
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
