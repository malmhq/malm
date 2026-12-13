import { Writable } from 'node:stream';
import { v4 as randomUUID } from 'uuid';
import { expect, test, vi } from 'vitest';
import { controllerProviderTrialStartSchema } from '@malm/eval-contracts';
import type { ControllerScope } from '@malm/eval-contracts';
import { providerChannel } from './channel.ts';

const scope: ControllerScope = {
  org_id: randomUUID(),
  execution_id: randomUUID(),
  trial_id: 'scenario-1-coding-agent-0-repeat-0',
  attempt: 1,
  request_id: randomUUID(),
  controller_id: randomUUID(),
  controller_epoch: 1,
};

const sandbox = { kind: 'e2b', id: 'e2b-sandbox-1', labels: { 'malm.io/intent': 'intent-1' } };
const reported = {
  event: 'trial_sandbox',
  trial_id: scope.trial_id,
  attempt: scope.attempt,
  harbor_trial_id: randomUUID(),
  timestamp: '2026-12-13T10:00:00.000Z',
  harbor_directory: `/malm/trials/${scope.trial_id}/attempts/1/evidence/harbor/${scope.trial_id}__a1`,
  sandbox,
};

/** A host transport that answers each written controller request as the controller would. */
const transportFor = (status: 'recorded' | 'denied') => {
  const requests: unknown[] = [];
  const pending: string[] = [];
  const waiters: Array<(value: IteratorResult<string>) => void> = [];
  let ended = false;
  const push = (line: string) => {
    const waiter = waiters.shift();
    if (waiter) {
      waiter({ value: line, done: false });
    } else {
      pending.push(line);
    }
  };
  const replies: AsyncIterator<string> = {
    next: () => {
      const line = pending.shift();
      if (line !== undefined) {
        return Promise.resolve({ value: line, done: false });
      }
      if (ended) {
        return Promise.resolve({ value: undefined, done: true });
      }
      return new Promise((resolve) => {
        waiters.push(resolve);
      });
    },
  };
  const output = new Writable({
    write(chunk, _encoding, callback) {
      const request = controllerProviderTrialStartSchema.parse(JSON.parse(String(chunk)));
      requests.push(request);
      push(
        JSON.stringify({
          protocol: 'controller_provider_v1',
          request_id: request.request_id,
          status,
        }),
      );
      callback();
    },
  });
  const close = () => {
    ended = true;
    for (const waiter of waiters.splice(0)) {
      waiter({ value: undefined, done: true });
    }
  };
  return { replies, output, requests, close };
};

test('a created sandbox is granted through one trial-start request in the channel scope', async () => {
  const transport = transportFor('recorded');
  const channel = providerChannel(transport, new AbortController(), scope);
  await expect(channel.sandbox(reported)).resolves.toStrictEqual({ status: 'recorded' });
  expect(transport.requests).toHaveLength(1);
  expect(transport.requests[0]).toMatchObject({
    protocol: 'controller_provider_v1',
    event: 'trial_start',
    trial_id: scope.trial_id,
    attempt: scope.attempt,
    harbor_trial_id: reported.harbor_trial_id,
    harbor_directory: reported.harbor_directory,
    sandbox,
  });
  await channel.close();
  transport.close();
});

test('a denied sandbox is reported back so the launcher can stop that trial', async () => {
  const transport = transportFor('denied');
  const channel = providerChannel(transport, new AbortController(), scope);
  // The sandbox exists: a rejection here would tear down the whole channel
  // instead of failing the one trial whose launch the controller refused.
  await expect(channel.sandbox(reported)).resolves.toStrictEqual({ status: 'denied' });
  await channel.close();
  transport.close();
});

test('a sandbox outside the channel scope never reaches the controller', async () => {
  const transport = transportFor('recorded');
  const write = vi.spyOn(transport.output, 'write');
  const channel = providerChannel(transport, new AbortController(), scope);
  await expect(
    channel.sandbox({ ...reported, trial_id: 'scenario-2-coding-agent-0-repeat-0' }),
  ).rejects.toThrow('outside its controller scope');
  expect(write).not.toHaveBeenCalled();
  await channel.close();
  transport.close();
});
