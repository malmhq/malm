import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  providerControlRequestSchema,
  sandboxIntentLabel,
  type ProviderControlRequest,
  type Sandbox,
} from '@malm/eval-contracts';
import type * as ProviderProfile from './provider-profile.ts';
import { providerControllerConfig } from '../config.fixture.ts';
import { providerSandbox, stopSandboxesByLabel } from './provider.ts';

const host = vi.hoisted(() => ({
  find: vi.fn(),
  kill: vi.fn(),
  removeKey: vi.fn(),
}));

vi.mock('./provider-control.ts', () => ({
  providerControl: { find: host.find, kill: host.kill },
}));
vi.mock('./provider-profile.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ProviderProfile>()),
  removeProviderKeyFile: host.removeKey,
}));

const config = providerControllerConfig();
const attempt = '1';
const scope = {
  org_id: '00000000-0000-4000-8000-000000000001',
  execution_id: '00000000-0000-4000-8000-000000000002',
  trial_id: 'scenario-1-coding-agent-0-repeat-1',
  attempt: Number(attempt),
  request_id: '00000000-0000-4000-8000-000000000003',
  controller_id: '60000000-0000-4000-8000-000000000001',
  controller_epoch: 1,
};
const intentId = '00000000-0000-4000-8000-000000000004';
const keyFile = '/var/lib/malm-controller/executions/attempt/control/provider-key';

const operation = (overrides: Record<string, unknown> = {}): ProviderControlRequest =>
  providerControlRequestSchema.parse({
    protocol: 'controller_provider_v1',
    operation: 'plan',
    directory: '/var/lib/malm-controller/executions/attempt/control/intent',
    scope,
    intent_id: intentId,
    provider: 'e2b',
    labels: { 'malm.io/trial': scope.trial_id },
    key_file: keyFile,
    sandbox_timeout_sec: 900,
    ...overrides,
  });

const recorded = (overrides: Partial<Sandbox> = {}): Sandbox => ({
  kind: 'e2b',
  id: 'e2b-sandbox-1',
  labels: { 'malm.io/trial': scope.trial_id, [sandboxIntentLabel]: intentId },
  detail: { provider: 'e2b' },
  ...overrides,
});

beforeEach(() => {
  vi.resetAllMocks();
  host.removeKey.mockResolvedValue(undefined);
});

describe('the provider intent', () => {
  test('is named and labelled before any provider call', async () => {
    const intent = await providerSandbox.plan(config, operation());
    expect(intent.kind).toStrictEqual('e2b');
    expect(intent.name).toMatch(/^malm-[a-f0-9]{32}$/u);
    expect(intent.labels).toStrictEqual({
      'malm.io/trial': scope.trial_id,
      [sandboxIntentLabel]: intentId,
    });
    expect(intent.spec).toStrictEqual({
      provider: 'e2b',
      artifact_sha256: config.CONTROLLER_RUNTIME_SHA256,
      sandbox_timeout_sec: 900,
      key_file: keyFile,
    });
    expect(host.find).not.toHaveBeenCalled();
    expect(host.kill).not.toHaveBeenCalled();
  });

  test('matches only the same provider, name, timeout and intent', async () => {
    const intent = await providerSandbox.plan(config, operation());
    expect(providerSandbox.plannedFor(intent, operation())).toBe(true);
    expect(providerSandbox.plannedFor(intent, operation({ sandbox_timeout_sec: 901 }))).toBe(false);
    expect(providerSandbox.plannedFor(intent, operation({ provider: 'docker' }))).toBe(false);
    expect(providerSandbox.artifact(intent)).toStrictEqual(config.CONTROLLER_RUNTIME_SHA256);
  });
});

describe('observing a provider sandbox', () => {
  test('finds the sandbox the intent labels name and adopts its identity', async () => {
    host.find.mockResolvedValue({
      sandbox_id: 'e2b-sandbox-7',
      labels: { 'malm.io/trial': scope.trial_id, [sandboxIntentLabel]: intentId },
    });
    const observed = await providerSandbox.observe(config, operation());
    expect(host.find).toHaveBeenCalledWith(config, {
      provider: 'e2b',
      keyFile,
      labels: { 'malm.io/trial': scope.trial_id, [sandboxIntentLabel]: intentId },
    });
    expect(observed).toStrictEqual({
      state: 'ready',
      sandbox: recorded({ id: 'e2b-sandbox-7' }),
      ended: false,
    });
  });

  test('reports absent only when the provider answers that nothing matched', async () => {
    host.find.mockResolvedValue(null);
    await expect(providerSandbox.observe(config, operation())).resolves.toStrictEqual({
      state: 'absent',
    });
  });

  test('ignores provider metadata outside the intent labels', async () => {
    host.find.mockResolvedValue({
      sandbox_id: 'e2b-sandbox-1',
      labels: { ...recorded().labels, environment_name: 'malm', session_id: 'trial__env' },
    });
    const observed = await providerSandbox.observe(config, operation(), recorded());
    if (observed.state === 'absent') {
      throw new Error('The adopted sandbox is missing.');
    }
    expect(observed.sandbox.labels).toStrictEqual(recorded().labels);
    expect(providerSandbox.refines(recorded(), observed.sandbox)).toBe(true);
  });

  test('looks a recorded sandbox up by id, not by labels', async () => {
    host.find.mockResolvedValue({ sandbox_id: 'e2b-sandbox-1', labels: recorded().labels });
    const observed = await providerSandbox.observe(config, operation(), recorded());
    expect(host.find).toHaveBeenCalledWith(config, {
      provider: 'e2b',
      keyFile,
      sandboxId: 'e2b-sandbox-1',
    });
    expect(observed).toStrictEqual({
      state: 'ready',
      sandbox: recorded(),
      ended: false,
    });
  });

  test('refuses a recorded sandbox of another provider', async () => {
    await expect(
      providerSandbox.observe(config, operation(), recorded({ kind: 'docker' })),
    ).rejects.toMatchObject({ code: 'SANDBOX_RECORD_INVALID' });
    expect(host.find).not.toHaveBeenCalled();
  });

  test('refuses a key file outside the controller state directory', async () => {
    await expect(
      providerSandbox.observe(config, operation({ key_file: '/etc/shadow' })),
    ).rejects.toMatchObject({ code: 'SANDBOX_RECORD_INVALID' });
    await expect(
      providerSandbox.observe(
        config,
        operation({ key_file: '/var/lib/malm-controller/../etc/shadow' }),
      ),
    ).rejects.toMatchObject({ code: 'SANDBOX_RECORD_INVALID' });
    expect(host.find).not.toHaveBeenCalled();
  });
});

describe('stopping and releasing a provider sandbox', () => {
  test('confirms the kill with the provider and records the stop', async () => {
    host.kill.mockResolvedValue(true);
    const stopped = await providerSandbox.stop(config, operation(), recorded());
    expect(host.kill).toHaveBeenCalledWith(config, {
      provider: 'e2b',
      sandboxId: 'e2b-sandbox-1',
      keyFile,
    });
    expect(providerSandbox.stopped(stopped, recorded())).toBe(true);
    expect(providerSandbox.released(stopped, recorded(), null)).toBe(false);
    // Release still needs the key to prove the sandbox absent.
    expect(host.removeKey).not.toHaveBeenCalled();
  });

  test('refuses to stop with a key file outside the controller state', async () => {
    await expect(
      providerSandbox.stop(config, operation({ key_file: '/etc/shadow' }), recorded()),
    ).rejects.toMatchObject({ code: 'SANDBOX_RECORD_INVALID' });
    expect(host.kill).not.toHaveBeenCalled();
    expect(host.removeKey).not.toHaveBeenCalled();
  });

  test('does not record a stop the provider did not confirm', async () => {
    host.kill.mockResolvedValue(false);
    await expect(providerSandbox.stop(config, operation(), recorded())).rejects.toMatchObject({
      code: 'SANDBOX_PROVIDER_UNREACHABLE',
    });
    expect(host.removeKey).not.toHaveBeenCalled();
  });

  test('releases the workspace only after the acknowledgement, and says so in the proof', async () => {
    host.find.mockResolvedValue(null);
    const proof = await providerSandbox.release(config, operation(), {
      sandbox: recorded(),
      acknowledgementSha256: 'c'.repeat(64),
    });
    expect(host.find).toHaveBeenCalledWith(config, {
      provider: 'e2b',
      sandboxId: 'e2b-sandbox-1',
      labels: recorded().labels,
      keyFile,
    });
    expect(providerSandbox.released(proof, recorded(), 'c'.repeat(64))).toBe(true);
    expect(providerSandbox.released(proof, recorded(), null)).toBe(false);
    expect(host.removeKey).toHaveBeenCalledWith(config, keyFile);
  });

  test('kills a sandbox still alive when it releases the workspace', async () => {
    host.find.mockResolvedValue({ sandbox_id: 'e2b-sandbox-1', labels: recorded().labels });
    host.kill.mockResolvedValue(true);
    await providerSandbox.release(config, operation(), {
      sandbox: recorded(),
      acknowledgementSha256: 'c'.repeat(64),
    });
    expect(host.kill).toHaveBeenCalledTimes(1);
  });

  test('removes a sandbox whose task never started', async () => {
    host.find.mockResolvedValue(null);
    const proof = await providerSandbox.removeUnstarted(config, operation(), recorded());
    expect(proof.kind).toStrictEqual('e2b');
    expect(providerSandbox.released(proof, recorded(), null)).toBe(true);
    expect(host.removeKey).toHaveBeenCalledWith(config, keyFile);
  });

  test('proves absence only when the provider holds nothing for the intent', async () => {
    host.find.mockResolvedValue(null);
    const proof = await providerSandbox.confirmAbsent(config, operation(), recorded());
    expect(providerSandbox.absent(proof, recorded())).toBe(true);
    expect(providerSandbox.absent(proof, null)).toBe(false);
  });

  test('refuses to prove absence while the sandbox exists', async () => {
    host.find.mockResolvedValue({ sandbox_id: 'e2b-sandbox-1', labels: recorded().labels });
    await expect(
      providerSandbox.confirmAbsent(config, operation(), recorded()),
    ).rejects.toMatchObject({ code: 'SANDBOX_ORPHAN_REMOVED' });
  });
});

describe('provider records', () => {
  test('refine only when the identity and labels are unchanged', async () => {
    const intent = await providerSandbox.plan(config, operation());
    expect(providerSandbox.names(intent, recorded())).toBe(true);
    expect(providerSandbox.names(intent, recorded({ labels: {} }))).toBe(false);
    expect(providerSandbox.refines(recorded(), recorded())).toBe(true);
    expect(providerSandbox.refines(recorded(), recorded({ labels: { other: 'x' } }))).toBe(false);
    expect(providerSandbox.startable(recorded())).toBe(true);
  });

  test('refuse a malformed stored intent or proof', async () => {
    const intent = await providerSandbox.plan(config, operation());
    expect(() =>
      providerSandbox.plannedFor({ ...intent, spec: { provider: 'e2b' } }, operation()),
    ).toThrow(/invalid/u);
    expect(() =>
      providerSandbox.stopped(
        { kind: 'e2b', observed_at: new Date().toISOString(), detail: null },
        recorded(),
      ),
    ).toThrow();
  });

  test('a provider grant is not a placement', async () => {
    const intent = await providerSandbox.plan(config, operation());
    expect(() => providerSandbox.grant(scope, intent, recorded())).toThrow(/no placement grant/u);
  });
});

describe('stopping by label', () => {
  test('finds the labelled sandbox, kills it by id and drops the key without waiting for proof', async () => {
    host.find.mockResolvedValue({ sandbox_id: 'e2b-sandbox-9', labels: recorded().labels });
    host.kill.mockResolvedValue(true);
    await stopSandboxesByLabel(config, operation());
    expect(host.find).toHaveBeenCalledWith(config, {
      provider: 'e2b',
      keyFile,
      labels: { 'malm.io/trial': scope.trial_id, [sandboxIntentLabel]: intentId },
    });
    expect(host.kill).toHaveBeenCalledWith(config, {
      provider: 'e2b',
      sandboxId: 'e2b-sandbox-9',
      keyFile,
    });
    expect(host.removeKey).toHaveBeenCalledWith(config, keyFile);
  });

  test('does nothing to the provider when no sandbox carries the labels', async () => {
    host.find.mockResolvedValue(null);
    await stopSandboxesByLabel(config, operation());
    expect(host.kill).not.toHaveBeenCalled();
    expect(host.removeKey).toHaveBeenCalledWith(config, keyFile);
  });
});
