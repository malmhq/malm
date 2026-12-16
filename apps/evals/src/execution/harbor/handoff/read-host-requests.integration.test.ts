import { v4 as randomUUID } from 'uuid';
import { PassThrough, Duplex } from 'node:stream';
import { createInterface } from 'node:readline';
import { expect, test } from 'vitest';
import { parseJson } from '@malm/contracts';
import { evalErrors, EvaluationError } from '../../errors.ts';
import { readHostRequests } from './read-host-requests.ts';

test('a waiting admission cannot block a release response on the lifecycle channel', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const channel = Duplex.from({ readable: input, writable: output });
  const replies = createInterface({ input: output });
  const admission = Promise.withResolvers<undefined>();
  const admissionId = randomUUID();
  const releaseId = randomUUID();
  const received: string[] = [];
  const reading = (async () => {
    for await (const line of replies) {
      received.push(line);
    }
  })();
  const consume = readHostRequests(channel, {
    recordEvent: () => Promise.resolve('trial'),
    handle: async (_body, id) => {
      if (id === admissionId) {
        await admission.promise;
      } else {
        admission.resolve(undefined);
      }
      return { admission_id: id };
    },
    onFailure: (error) => {
      throw error;
    },
  });
  input.write(JSON.stringify({ event: 'model_admit', request_id: admissionId }) + '\n');
  input.write(JSON.stringify({ event: 'model_release', request_id: releaseId }) + '\n');
  await new Promise<void>((resolve) => setImmediate(resolve));
  input.end();
  await consume;
  output.end();
  await reading;
  expect(received.map((line) => parseJson(line))).toStrictEqual([
    { request_id: releaseId, admission_id: releaseId },
    { request_id: admissionId, admission_id: admissionId },
  ]);
});

test('a provider reports its sandbox after its trial start and gets the grant decision', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const channel = Duplex.from({ readable: input, writable: output });
  const replies = createInterface({ input: output });
  const startId = randomUUID();
  const sandboxId = randomUUID();
  const received: string[] = [];
  const recorded: unknown[] = [];
  const reported: unknown[] = [];
  const reading = (async () => {
    for await (const line of replies) {
      received.push(line);
    }
  })();
  // Harbor creates no sandbox before its start hook, so a provider run passes
  // no start handler: the sandbox arrives as its own acknowledged event.
  const consume = readHostRequests(channel, {
    recordEvent: (value) => {
      recorded.push(value);
      return Promise.resolve('scenario-1-coding-agent-0-repeat-0');
    },
    handle: () => Promise.reject(new Error('A provider run sends no host request.')),
    onFailure: (error) => {
      throw error;
    },
    onTrialSandbox: (value) => {
      reported.push(value);
      return Promise.resolve({ status: 'recorded' });
    },
  });
  const identity = {
    trial_id: 'scenario-1-coding-agent-0-repeat-0',
    attempt: 1,
    harbor_trial_id: randomUUID(),
    timestamp: '2026-12-13T10:00:00.000Z',
    harbor_directory: '/malm/trials/scenario-1/attempt-1',
  };
  input.write(
    JSON.stringify({
      ...identity,
      request_id: startId,
      event: 'trial_started',
      scenario_id: 'scenario-1',
      coding_agent_index: 0,
    }) + '\n',
  );
  input.write(
    JSON.stringify({
      ...identity,
      request_id: sandboxId,
      event: 'trial_sandbox',
      sandbox: { kind: 'e2b', id: 'e2b-sandbox-1', labels: { 'malm.io/trial': 'trial-1' } },
    }) + '\n',
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  input.end();
  await consume;
  output.end();
  await reading;
  expect(recorded).toStrictEqual([
    {
      ...identity,
      event: 'trial_started',
      scenario_id: 'scenario-1',
      coding_agent_index: 0,
    },
  ]);
  expect(reported).toStrictEqual([
    {
      ...identity,
      event: 'trial_sandbox',
      sandbox: { kind: 'e2b', id: 'e2b-sandbox-1', labels: { 'malm.io/trial': 'trial-1' } },
    },
  ]);
  expect(received.map((line) => parseJson(line))).toStrictEqual([
    { request_id: startId, trial_id: 'scenario-1-coding-agent-0-repeat-0' },
    { request_id: sandboxId, status: 'recorded' },
  ]);
});

test.each([
  {
    label: 'a structured Malm error',
    error: () => new EvaluationError(evalErrors.missingEnvironmentValues(['ANTHROPIC_API_KEY'])),
    expected:
      'EVAL_MODEL_ADMISSION_REFUSED: Missing required evaluation environment variable: ANTHROPIC_API_KEY. No evaluation execution was started.',
  },
  {
    label: 'a structured Malm error outside the allowlist',
    error: () =>
      new EvaluationError(
        evalErrors.readinessFailed({ message: 'synthetic-secret-value' }, '/tmp'),
      ),
    expected:
      'EVAL_MODEL_ADMISSION_REFUSED: Malm could not complete this lifecycle request. Inspect saved run evidence.',
  },
  {
    label: 'an unknown error',
    error: () => new Error('synthetic-secret-value'),
    expected:
      'EVAL_MODEL_ADMISSION_REFUSED: Malm could not complete this lifecycle request. Inspect saved run evidence.',
  },
])(
  'a refused model admission replies with a stable code for $label',
  async ({ error, expected }) => {
    const input = new PassThrough();
    const output = new PassThrough();
    const channel = Duplex.from({ readable: input, writable: output });
    const replies = createInterface({ input: output });
    const admissionId = randomUUID();
    const received: string[] = [];
    const reading = (async () => {
      for await (const line of replies) {
        received.push(line);
      }
    })();
    const consume = readHostRequests(channel, {
      recordEvent: () => Promise.resolve('trial'),
      handle: () => Promise.reject(error()),
      onFailure: () => undefined,
    });
    input.write(JSON.stringify({ event: 'model_admit', request_id: admissionId }) + '\n');
    input.end();
    await consume;
    output.end();
    await reading;
    expect(received.map((line) => parseJson(line))).toStrictEqual([
      { request_id: admissionId, error: expected },
    ]);
  },
);
