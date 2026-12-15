import { beforeEach, expect, test, vi } from 'vitest';
import type * as ModelSecret from '../model-secret.ts';
import type * as ProviderProfile from '../sandbox/provider-profile.ts';
import { openDatabase } from '../../../../database/connection.ts';
import { providerControllerConfig } from '../config.fixture.ts';
import { prepareProviderReview } from './provider.ts';

const host = vi.hoisted(() => ({
  selection: vi.fn<() => Promise<unknown>>(),
  providerKey: vi.fn<() => Promise<string>>(),
  modelSecret: vi.fn<() => Promise<unknown>>(),
  ensureSecret: vi.fn<(request: unknown) => Promise<string>>(),
  writeKey: vi.fn<() => Promise<string>>(),
  removeKey: vi.fn<() => Promise<void>>(),
}));

vi.mock('../sandbox/selection.ts', () => ({
  readControllerSandboxSelection: host.selection,
}));
vi.mock('../sandbox/provider-profile.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ProviderProfile>()),
  readSandboxProviderKey: host.providerKey,
  writeProviderKeyFile: host.writeKey,
  removeProviderKeyFile: host.removeKey,
}));
vi.mock('../sandbox/model-secret.ts', () => ({ ensureProviderModelSecret: host.ensureSecret }));
vi.mock('../model-secret.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ModelSecret>()),
  controllerModelSecret: host.modelSecret,
}));

const config = providerControllerConfig();
const pool = openDatabase('postgresql://malm_controller:fixture-db-password@127.0.0.1/malm');
const scope = {
  org_id: '00000000-0000-4000-8000-000000000001',
  execution_id: '00000000-0000-4000-8000-000000000002',
};
const directory = '/var/lib/malm-controller/executions/execution/review';
const sessionId = '00000000-0000-4000-8000-000000000003';
const agent = {
  kind: 'claude' as const,
  model: 'anthropic/claude-sonnet-5-5',
  auth: { kind: 'api-key' as const, key_env: 'ANTHROPIC_API_KEY' },
};
const modelSecret = {
  provider: 'anthropic',
  id: '00000000-0000-4000-8000-000000000004',
  revision: 2,
  name: 'anthropic',
  value: 'model-key',
};

const prepare = () =>
  prepareProviderReview({
    config,
    pool,
    scope,
    agent,
    provider: 'e2b',
    directory,
    sessionId,
    signal: new AbortController().signal,
  });

beforeEach(() => {
  vi.resetAllMocks();
  host.selection.mockResolvedValue({ provider: 'e2b', secret: 'e2b' });
  host.providerKey.mockResolvedValue('provider-key');
  host.modelSecret.mockResolvedValue(modelSecret);
  host.ensureSecret.mockResolvedValue('malm-model-secret');
  host.writeKey.mockResolvedValue('/var/lib/malm-controller/key');
  host.removeKey.mockResolvedValue(undefined);
});

test('a sandbox changed during the review is refused before any key is written', async () => {
  host.selection.mockResolvedValue({ provider: 'docker', secret: null });

  await expect(prepare()).rejects.toThrow(/sandbox changed/u);
  expect(host.writeKey).not.toHaveBeenCalled();
});

test('an API key on E2B still goes through the proxy rule and never into the sandbox', async () => {
  const { sandbox } = await prepare();

  expect(host.ensureSecret).toHaveBeenCalledTimes(1);
  expect(sandbox).toStrictEqual({
    protocol: 'controller_provider_review_v1',
    provider: 'e2b',
    sandbox_timeout_sec: config.CONTROLLER_SANDBOX_TIMEOUT_SEC,
    labels: {
      'malm.io/org': scope.org_id,
      'malm.io/execution': scope.execution_id,
      'malm.io/purpose': 'review',
      'malm.io/review': sessionId,
    },
    model_secret: {
      name: 'malm-model-secret',
      host: 'api.anthropic.com',
      header: 'x-api-key',
      prefix: '',
    },
    key_file: `${directory}/control/provider-key`,
    session_id: sessionId,
  });
  expect(JSON.stringify(sandbox)).not.toContain(modelSecret.value);
});

test('a plan reviewer on E2B has no proxy rule: its login is delivered, and no model key is stored', async () => {
  const planAgent = {
    kind: 'claude' as const,
    model: agent.model,
    auth: { kind: 'claude-plan' as const },
  };
  const { sandbox } = await prepareProviderReview({
    config,
    pool,
    scope,
    agent: planAgent,
    provider: 'e2b',
    directory,
    sessionId,
    signal: new AbortController().signal,
  });

  expect(host.modelSecret).not.toHaveBeenCalled();
  expect(host.ensureSecret).not.toHaveBeenCalled();
  expect(sandbox).not.toHaveProperty('model_secret');
  expect(host.writeKey).toHaveBeenCalledTimes(1);
});
