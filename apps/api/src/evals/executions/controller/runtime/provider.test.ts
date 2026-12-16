import { beforeEach, expect, test, vi } from 'vitest';
import { providerControlRequestSchema, sandboxIntentLabel } from '@malm/eval-contracts';
import type * as ProviderProfile from '../sandbox/provider-profile.ts';
import { controllerLaunchFactSchema } from '../config.schema.ts';
import { providerControllerConfig } from '../config.fixture.ts';
import { names, releaseProves } from '../sandbox/identity.ts';
import { grantProviderTrial, prepareProviderLaunch } from './provider.ts';

import { openDatabase } from '../../../../database/connection.ts';

const host = vi.hoisted(() => ({
  save: vi.fn<(path: string, value: unknown) => Promise<void>>(),
  pin: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  record: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  grant: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  observeBeforeLaunch: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  find: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  kill: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  removeKey: vi.fn<(path: string) => Promise<void>>(),
}));

vi.mock('../state.ts', () => ({
  saveControllerFact: host.save,
  optionalControllerFact: vi.fn(),
  readControllerFact: vi.fn(),
}));
vi.mock('../ownership.ts', () => ({
  pinTrialLaunch: host.pin,
  recordTrialSandbox: host.record,
  grantTrialStart: host.grant,
}));
vi.mock('../observation-lifecycle.ts', () => ({ observeBeforeLaunch: host.observeBeforeLaunch }));
vi.mock('../sandbox/provider-control.ts', () => ({
  providerControl: { find: host.find, kill: host.kill },
}));
vi.mock('../sandbox/provider-profile.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ProviderProfile>()),
  removeProviderKeyFile: host.removeKey,
}));

const config = providerControllerConfig();
const scope = {
  org_id: '00000000-0000-4000-8000-000000000001',
  execution_id: '00000000-0000-4000-8000-000000000002',
  trial_id: 'scenario-1-coding-agent-0-repeat-1',
  attempt: 1,
  request_id: '00000000-0000-4000-8000-000000000003',
  controller_id: '60000000-0000-4000-8000-000000000001',
};
const root = '/var/lib/malm-controller/executions/execution/trial/1';
const keyFile = `${root}/control/provider-key`;
const pool = openDatabase('postgresql://malm_controller:fixture-db-password@127.0.0.1/malm');

beforeEach(() => {
  vi.resetAllMocks();
  host.save.mockResolvedValue(undefined);
  host.pin.mockResolvedValue(undefined);
  host.record.mockResolvedValue(undefined);
  host.grant.mockResolvedValue(undefined);
  host.observeBeforeLaunch.mockResolvedValue(null);
});

test('the intent is recorded and journaled before Harbor may create a sandbox', async () => {
  const { operation, intent } = await prepareProviderLaunch({
    config,
    pool,
    scope,
    root,
    signal: new AbortController().signal,
    provider: 'e2b',
    keyFile,
  });

  expect(operation.protocol).toStrictEqual('controller_provider_v1');
  expect(operation.key_file).toStrictEqual(keyFile);
  expect(operation.sandbox_timeout_sec).toStrictEqual(config.CONTROLLER_SANDBOX_TIMEOUT_SEC);
  expect(intent.labels).toStrictEqual({
    'malm.io/org': scope.org_id,
    'malm.io/execution': scope.execution_id,
    'malm.io/trial': scope.trial_id,
    'malm.io/attempt': '1',
    [sandboxIntentLabel]: intent.labels[sandboxIntentLabel],
  });
  expect(host.pin).toHaveBeenCalledWith(pool, scope, intent);
  expect(host.observeBeforeLaunch).toHaveBeenCalledTimes(1);
  expect(host.save.mock.calls.map(([path]) => path)).toStrictEqual([
    `${root}/launch-intent.json`,
    `${root}/placement-requested.json`,
  ]);
  // The first fact is the exact intent and operation recovery reads back.
  expect(
    controllerLaunchFactSchema.parse(host.save.mock.calls[0]?.[1]).operation.protocol,
  ).toStrictEqual('controller_provider_v1');
  expect(host.find).not.toHaveBeenCalled();
});

test('a reported sandbox is recorded and granted exactly once', async () => {
  const launch = await prepareProviderLaunch({
    config,
    pool,
    scope,
    root,
    signal: new AbortController().signal,
    provider: 'e2b',
    keyFile,
  });
  const report = {
    kind: 'e2b',
    id: 'e2b-sandbox-1',
    labels: launch.intent.labels,
  };
  const granted = await grantProviderTrial({
    pool,
    scope,
    launch,
    report,
    assertLive: () => undefined,
  });

  expect(host.record).toHaveBeenCalledWith(pool, scope, {
    kind: 'e2b',
    id: 'e2b-sandbox-1',
    labels: launch.intent.labels,
    detail: { provider: 'e2b' },
  });
  expect(host.grant).toHaveBeenCalledTimes(1);
  expect(granted.sandbox.id).toStrictEqual('e2b-sandbox-1');
});

test('a report from another provider is refused before anything is recorded', async () => {
  const launch = await prepareProviderLaunch({
    config,
    pool,
    scope,
    root,
    signal: new AbortController().signal,
    provider: 'e2b',
    keyFile,
  });
  await expect(
    grantProviderTrial({
      pool,
      scope,
      launch,
      report: { kind: 'docker', id: 'other', labels: launch.intent.labels },
      assertLive: () => undefined,
    }),
  ).rejects.toMatchObject({ code: 'ATTEMPT_RUNTIME_CONFLICT' });
  expect(host.record).not.toHaveBeenCalled();
  expect(host.grant).not.toHaveBeenCalled();
});

test('a crash before the start hook adopts the sandbox by its intent labels', async () => {
  const { operation, intent } = await prepareProviderLaunch({
    config,
    pool,
    scope,
    root,
    signal: new AbortController().signal,
    provider: 'e2b',
    keyFile,
  });
  host.find.mockResolvedValue({ sandbox_id: 'e2b-sandbox-9', labels: intent.labels });
  const { sandbox } = await import('../sandbox/adapter.ts');
  const observed = await sandbox.observe(config, operation);
  expect(host.find).toHaveBeenCalledWith(config, {
    provider: 'e2b',
    keyFile,
    labels: intent.labels,
  });
  expect(observed.state).toStrictEqual('ready');
  if (observed.state === 'absent') {
    throw new Error('The adopted sandbox is missing.');
  }
  expect(names(intent, observed.sandbox)).toBe(true);
});

test('a crash with an unstarted sandbox removes it and proves the release', async () => {
  const { operation, intent } = await prepareProviderLaunch({
    config,
    pool,
    scope,
    root,
    signal: new AbortController().signal,
    provider: 'e2b',
    keyFile,
  });
  host.find.mockResolvedValue({ sandbox_id: 'e2b-sandbox-9', labels: intent.labels });
  host.kill.mockResolvedValue(true);
  const { sandbox } = await import('../sandbox/adapter.ts');
  const identity = {
    kind: 'e2b',
    id: 'e2b-sandbox-9',
    labels: intent.labels,
    detail: { provider: 'e2b' },
  };
  const proof = await sandbox.release(config, operation, {
    sandbox: identity,
    acknowledgementSha256: null,
  });
  expect(host.kill).toHaveBeenCalledWith(config, {
    provider: 'e2b',
    sandboxId: 'e2b-sandbox-9',
    labels: operation.labels,
    keyFile,
  });
  expect(releaseProves(proof, identity, null)).toBe(true);
  expect(host.removeKey).toHaveBeenCalledWith(config, keyFile);
});

test('a cancel mid-trial stops the sandbox the provider holds', async () => {
  const { operation, intent } = await prepareProviderLaunch({
    config,
    pool,
    scope,
    root,
    signal: new AbortController().signal,
    provider: 'e2b',
    keyFile,
  });
  host.kill.mockResolvedValue(true);
  const { sandbox } = await import('../sandbox/adapter.ts');
  const identity = {
    kind: 'e2b',
    id: 'e2b-sandbox-9',
    labels: intent.labels,
    detail: { provider: 'e2b' },
  };
  await sandbox.stop(config, operation, identity);
  expect(host.kill).toHaveBeenCalledWith(config, {
    provider: 'e2b',
    sandboxId: 'e2b-sandbox-9',
    labels: operation.labels,
    keyFile,
  });
  expect(providerControlRequestSchema.parse(operation).provider).toStrictEqual('e2b');
});
