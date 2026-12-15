import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  providerControlRequestSchema,
  sandboxIntentLabel,
  type ProviderControlRequest,
  type Sandbox,
} from '@malm/eval-contracts';
import type * as ProviderProfile from './provider-profile.ts';
import { providerControllerConfig } from '../config.fixture.ts';
import { plannedFor, releaseProves } from './identity.ts';
import { providerSandbox } from './provider.ts';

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
const scope = {
  org_id: '00000000-0000-4000-8000-000000000001',
  execution_id: '00000000-0000-4000-8000-000000000002',
  trial_id: 'scenario-1-coding-agent-0-repeat-1',
  attempt: 1,
  request_id: '00000000-0000-4000-8000-000000000003',
  controller_id: '60000000-0000-4000-8000-000000000001',
};
const intentId = '00000000-0000-4000-8000-000000000004';
const attemptLabels = {
  'malm.io/org': scope.org_id,
  'malm.io/execution': scope.execution_id,
  'malm.io/trial': scope.trial_id,
  'malm.io/attempt': '1',
};
const intentLabels = { ...attemptLabels, [sandboxIntentLabel]: intentId };
const project = 'scenario-1-coding-agent-0-repeat-1__a1__env';

// Docker has no provider key, so the request carries no key file.
const operation = (): ProviderControlRequest =>
  providerControlRequestSchema.parse({
    protocol: 'controller_provider_v1',
    operation: 'plan',
    directory: '/var/lib/malm-controller/executions/attempt/control/intent',
    scope,
    intent_id: intentId,
    provider: 'docker',
    labels: attemptLabels,
    sandbox_timeout_sec: 900,
  });

const recorded: Sandbox = {
  kind: 'docker',
  id: project,
  labels: intentLabels,
  detail: { provider: 'docker' },
};

beforeEach(() => {
  vi.resetAllMocks();
  host.removeKey.mockResolvedValue(undefined);
});

describe('a Docker sandbox', () => {
  test('is named and labelled by the intent before Docker is asked for anything', async () => {
    const intent = await providerSandbox.plan(config, operation());

    expect(intent.kind).toStrictEqual('docker');
    expect(intent.labels).toStrictEqual(intentLabels);
    expect(plannedFor(intent, operation())).toBe(true);
    expect(host.find).not.toHaveBeenCalled();
    expect(host.kill).not.toHaveBeenCalled();
  });

  test('is found after a controller restart by its labels alone, with no key', async () => {
    host.find.mockResolvedValue({ sandbox_id: project, labels: intentLabels });

    const observed = await providerSandbox.observe(config, operation());

    expect(host.find).toHaveBeenCalledWith(config, { provider: 'docker', labels: intentLabels });
    expect(observed.state).toStrictEqual('ready');
  });

  test('is stopped by the identity the restart found, with no proof awaited', async () => {
    host.kill.mockResolvedValue(true);

    await providerSandbox.stop(config, operation(), recorded);

    expect(host.kill).toHaveBeenCalledWith(config, {
      provider: 'docker',
      sandboxId: project,
      labels: operation().labels,
    });
  });

  test('is not recorded as stopped when Docker did not confirm the removal', async () => {
    host.kill.mockResolvedValue(false);

    await expect(providerSandbox.stop(config, operation(), recorded)).rejects.toThrow();
  });

  test('is stopped by its attempt labels when no identity was recorded', async () => {
    host.find.mockResolvedValueOnce({ sandbox_id: project, labels: intentLabels });
    host.kill.mockResolvedValue(true);

    await providerSandbox.stop(config, operation());

    expect(host.find).toHaveBeenCalledWith(config, { provider: 'docker', labels: intentLabels });
    expect(host.kill).toHaveBeenCalledWith(config, {
      provider: 'docker',
      sandboxId: project,
      labels: operation().labels,
    });
  });

  test('is released by its labels with nothing to find, and the release is proved', async () => {
    host.find.mockResolvedValueOnce(null);

    const proof = await providerSandbox.release(config, operation(), {
      sandbox: null,
      acknowledgementSha256: null,
    });

    expect(host.kill).not.toHaveBeenCalled();
    expect(releaseProves(proof, null, null)).toBe(true);
  });

  test('is removed when it never started and nothing is left behind', async () => {
    host.find.mockResolvedValue({ sandbox_id: project, labels: intentLabels });
    host.kill.mockResolvedValue(true);

    const proof = await providerSandbox.release(config, operation(), {
      sandbox: recorded,
      acknowledgementSha256: null,
    });

    expect(host.kill).toHaveBeenCalledTimes(1);
    expect(releaseProves(proof, recorded, null)).toBe(true);
  });
});
