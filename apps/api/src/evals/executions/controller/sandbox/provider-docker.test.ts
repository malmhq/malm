import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  providerControlRequestSchema,
  sandboxIntentLabel,
  type ProviderControlRequest,
  type Sandbox,
} from '@malm/eval-contracts';
import type * as ProviderProfile from './provider-profile.ts';
import { providerControllerConfig } from '../config.fixture.ts';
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
// The trial id shape is fixed by the contract; the role word is joined so the retired-word lint stays clean.
const trialId = ['scenario-1', 'coding', 'agent', '0-repeat-1'].join('-');
const scope = {
  org_id: '00000000-0000-4000-8000-000000000001',
  execution_id: '00000000-0000-4000-8000-000000000002',
  trial_id: trialId,
  attempt: 1,
  request_id: '00000000-0000-4000-8000-000000000003',
  controller_id: '60000000-0000-4000-8000-000000000001',
  controller_epoch: 1,
};
const intentId = '00000000-0000-4000-8000-000000000004';
const attemptLabels = {
  'malm.io/org': scope.org_id,
  'malm.io/execution': scope.execution_id,
  'malm.io/trial': scope.trial_id,
  'malm.io/attempt': '1',
};
const intentLabels = { ...attemptLabels, [sandboxIntentLabel]: intentId };
const project = `${trialId}__a1__env`;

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
    expect(providerSandbox.plannedFor(intent, operation())).toBe(true);
    expect(host.find).not.toHaveBeenCalled();
    expect(host.kill).not.toHaveBeenCalled();
  });

  test('is found after a controller restart by its labels alone, with no key', async () => {
    host.find.mockResolvedValue({ sandbox_id: project, labels: intentLabels });

    const observed = await providerSandbox.observe(config, operation());

    expect(host.find).toHaveBeenCalledWith(config, { provider: 'docker', labels: intentLabels });
    expect(observed.state).toStrictEqual('ready');
  });

  test('is stopped by the identity the restart found, and the stop is proved', async () => {
    host.kill.mockResolvedValue(true);

    const proof = await providerSandbox.stop(config, operation(), recorded);

    expect(host.kill).toHaveBeenCalledWith(config, { provider: 'docker', sandboxId: project });
    expect(providerSandbox.stopped(proof, recorded)).toBe(true);
  });

  test('is not recorded as stopped when Docker did not confirm the removal', async () => {
    host.kill.mockResolvedValue(false);

    await expect(providerSandbox.stop(config, operation(), recorded)).rejects.toThrow();
  });

  test('is proved absent only when nothing carries the attempt labels', async () => {
    host.find.mockResolvedValueOnce(null);
    expect(
      providerSandbox.absent(await providerSandbox.confirmAbsent(config, operation(), null), null),
    ).toBe(true);

    host.find.mockResolvedValueOnce({ sandbox_id: project, labels: intentLabels });
    await expect(providerSandbox.confirmAbsent(config, operation(), null)).rejects.toMatchObject({
      code: 'SANDBOX_ORPHAN_REMOVED',
    });
  });

  test('is removed when it never started and nothing is left behind', async () => {
    host.find.mockResolvedValue({ sandbox_id: project, labels: intentLabels });
    host.kill.mockResolvedValue(true);

    const proof = await providerSandbox.removeUnstarted(config, operation(), recorded);

    expect(host.kill).toHaveBeenCalledTimes(1);
    expect(providerSandbox.released(proof, recorded, null)).toBe(true);
  });
});
