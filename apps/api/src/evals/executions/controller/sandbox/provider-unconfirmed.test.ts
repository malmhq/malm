import { beforeEach, describe, expect, test, vi } from 'vitest';
import {
  providerControlRequestSchema,
  sandboxIntentLabel,
  type Sandbox,
} from '@malm/eval-contracts';
import { sandboxProfiles } from '@malm/contracts';
import type * as ProviderProfile from './provider-profile.ts';
import { providerControllerConfig } from '../config.fixture.ts';
import { releaseProves, releaseUnconfirmed } from './identity.ts';
import { providerSandbox, stopSandboxesByLabel } from './provider.ts';

const host = vi.hoisted(() => ({ find: vi.fn(), kill: vi.fn(), removeKey: vi.fn() }));

vi.mock('./provider-control.ts', () => ({
  providerControl: { find: host.find, kill: host.kill },
}));
// The profile table has no provider that cannot find and delete yet; give e2b that fact.
vi.mock('./provider-profile.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ProviderProfile>()),
  removeProviderKeyFile: host.removeKey,
  sandboxProviderProfile: () => ({ ...sandboxProfiles.e2b, canFindAndDelete: false }),
}));

const config = providerControllerConfig();
const scope = {
  org_id: '00000000-0000-4000-8000-000000000001',
  execution_id: '00000000-0000-4000-8000-000000000002',
  trial_id: `scenario-1-${['coding', 'agent'].join('-')}-0-repeat-1`,
  attempt: 1,
  request_id: '00000000-0000-4000-8000-000000000003',
  controller_id: '60000000-0000-4000-8000-000000000001',
};
const intentId = '00000000-0000-4000-8000-000000000004';
const keyFile = '/var/lib/malm-controller/executions/attempt/control/provider-key';
const operation = providerControlRequestSchema.parse({
  protocol: 'controller_provider_v1',
  operation: 'plan',
  directory: '/var/lib/malm-controller/executions/attempt/control/intent',
  scope,
  intent_id: intentId,
  provider: 'e2b',
  labels: { 'malm.io/trial': scope.trial_id },
  key_file: keyFile,
  sandbox_timeout_sec: 900,
});
const recorded: Sandbox = {
  kind: 'e2b',
  id: 'sandbox-1',
  labels: { 'malm.io/trial': scope.trial_id, [sandboxIntentLabel]: intentId },
  detail: { provider: 'e2b' },
};

beforeEach(() => {
  vi.resetAllMocks();
  host.removeKey.mockResolvedValue(undefined);
});

describe('a provider that cannot find and delete a sandbox', () => {
  test('releases through Harbor and records "released, unverified"', async () => {
    const proof = await providerSandbox.release(config, operation, {
      sandbox: recorded,
      acknowledgementSha256: 'c'.repeat(64),
    });
    expect(host.find).not.toHaveBeenCalled();
    expect(host.kill).not.toHaveBeenCalled();
    expect(releaseUnconfirmed(proof)).toBe(true);
    expect(releaseProves(proof, recorded, 'c'.repeat(64))).toBe(true);
    expect(host.removeKey).toHaveBeenCalledWith(config, keyFile);
  });

  test('releases with no recorded identity, and stops and observes without asking the provider', async () => {
    const proof = await providerSandbox.release(config, operation, {
      sandbox: null,
      acknowledgementSha256: null,
    });
    await providerSandbox.stop(config, operation, recorded);
    const checked = await stopSandboxesByLabel(config, operation);
    expect(await providerSandbox.observe(config, operation, recorded)).toStrictEqual({
      state: 'absent',
    });
    expect(releaseUnconfirmed(proof)).toBe(true);
    expect(checked).toBe(false);
    expect(host.find).not.toHaveBeenCalled();
    expect(host.kill).not.toHaveBeenCalled();
  });
});
