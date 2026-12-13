import { test, expect } from 'vitest';
import { join } from 'node:path';
import {
  controllerCaptureInvocationSchema,
  providerControlRequestSchema,
  sandboxIntentLabel,
  sandboxIntentSchema,
} from '@malm/eval-contracts';
import { host } from './collect-mocks.fixture.ts';
import { run, saveFact, useCollectHarness } from './collect-host.fixture.ts';
import {
  artifact,
  attemptPath,
  config,
  outcomeFor,
  requestedFor,
  resultFor,
  runtimeDirectory,
  scope,
  vault,
} from './collect.fixture.ts';
import { controllerLaunchFactSchema } from '../config.schema.ts';
import { readControllerFact } from '../state.ts';
import { controllerCollectedCaptureSchema } from './capture.schema.ts';

useCollectHarness();

const intentId = '50000000-0000-4000-8000-000000000001';
const labels = {
  'malm.io/org': scope.org_id,
  'malm.io/execution': scope.execution_id,
  'malm.io/trial': scope.trial_id,
  'malm.io/attempt': '1',
};

const launch = () => {
  const operation = providerControlRequestSchema.parse({
    protocol: 'controller_provider_v1',
    operation: 'plan',
    directory: join(attemptPath('control'), intentId),
    scope,
    intent_id: intentId,
    provider: 'e2b',
    labels,
    sandbox_timeout_sec: 3600,
  });
  const intent = sandboxIntentSchema.parse({
    kind: 'e2b',
    name: 'malm-' + 'f'.repeat(32),
    labels: { ...labels, [sandboxIntentLabel]: intentId },
    created_at: '2026-12-13T00:00:00.000Z',
    spec: {
      provider: 'e2b',
      artifact_sha256: artifact,
      sandbox_timeout_sec: 3600,
    },
  });
  return controllerLaunchFactSchema.parse({ scope, intent, operation });
};

test('provider evidence is sealed from the controller disk into the attempt capture', async () => {
  const result = resultFor(vault(), 'completed');
  await saveFact(attemptPath('launch-intent.json'), launch());
  await saveFact(attemptPath('runtime-requested.json'), requestedFor(false));
  await saveFact(attemptPath('runtime-exit.json'), {
    scope,
    code: 0,
    stdout: '',
    stderr: '',
    member_status: 'completed',
  });
  host.readOutcome.mockResolvedValue({
    ...outcomeFor('completed'),
    directory: join(runtimeDirectory(), 'run'),
  });
  host.runChild.mockResolvedValue({
    code: 0,
    stdout: JSON.stringify(result) + '\n',
    stderr: '',
  });

  await expect(run()).resolves.toStrictEqual(result);

  expect(host.runChild).toHaveBeenCalledTimes(1);
  const [, input] = host.runChild.mock.calls[0] ?? [];
  expect(input).toMatchObject({
    entry: 'trial-capture.js',
    local: true,
    directory: join(runtimeDirectory(), 'run'),
  });
  const invocation = controllerCaptureInvocationSchema.parse(input?.invocation);
  expect(invocation.collection.compute_workspace).toBeUndefined();
  expect(invocation.collection.spool_directory).toStrictEqual(vault());
  expect(invocation.collection.controller_directory).toStrictEqual(join(runtimeDirectory(), 'run'));
  expect(host.download).not.toHaveBeenCalled();
  await expect(
    readControllerFact(attemptPath('capture-collected.json'), controllerCollectedCaptureSchema),
  ).resolves.toMatchObject({ scope, result });
  expect(config.CONTROLLER_RUNTIME_SHA256).toStrictEqual(artifact);
});

test('a provider capture without its acknowledged runtime outcome is refused', async () => {
  await saveFact(attemptPath('launch-intent.json'), launch());
  await saveFact(attemptPath('runtime-requested.json'), requestedFor(false));
  host.readOutcome.mockResolvedValue({
    ...outcomeFor('completed'),
    directory: join(runtimeDirectory(), 'run'),
  });
  await expect(run()).rejects.toThrow(/Provider capture requires/u);
  expect(host.runChild).not.toHaveBeenCalled();
});

test('a provider runtime recorded as a compute placement is refused', async () => {
  await saveFact(attemptPath('launch-intent.json'), launch());
  await saveFact(attemptPath('runtime-requested.json'), requestedFor(true));
  host.readOutcome.mockResolvedValue({
    ...outcomeFor('completed'),
    directory: join(runtimeDirectory(), 'run'),
  });
  await expect(run()).rejects.toThrow(/Provider capture requires/u);
  expect(host.runChild).not.toHaveBeenCalled();
});
