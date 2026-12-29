import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { controllerScopeSchema } from '@malm/eval-contracts';
import { openDatabase } from '../../../database/connection.ts';
import type * as State from './state.ts';
import type * as Provider from './sandbox/provider.ts';
import { providerControllerConfig } from './config.fixture.ts';
import { recoverControllerAttempt } from './recovery.ts';
import { requeueAttempt } from './requeue.ts';
import { controllerAttemptDirectory } from './runtime.ts';

const host = vi.hoisted(() => ({
  facts: vi.fn(),
  release: vi.fn(),
  stop: vi.fn(),
}));

vi.mock('./recovery-facts.ts', () => ({ readRecoveryFacts: host.facts }));
vi.mock('./recovery-no-start.ts', () => ({ releaseNoStart: host.release }));
vi.mock('./sandbox/provider.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Provider>()),
  stopSandboxesByLabel: host.stop,
}));
vi.mock('./credential-gates.ts', () => ({ scopeControllerSecrets: () => Promise.resolve() }));
vi.mock('./launch-failure.ts', () => ({
  readControllerLaunchFailure: () => Promise.resolve(null),
}));
vi.mock('./state.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof State>()),
  optionalControllerFact: () => Promise.resolve({ operation: { provider: 'e2b' } }),
}));

const scope = controllerScopeSchema.parse({
  org_id: '00000000-0000-4000-8000-000000000001',
  execution_id: '00000000-0000-4000-8000-000000000002',
  trial_id: `scenario-1-${['coding', 'agent'].join('-')}-0-repeat-1`,
  attempt: 1,
  request_id: '00000000-0000-4000-8000-000000000003',
  controller_id: '60000000-0000-4000-8000-000000000001',
});
const pool = openDatabase('postgresql://fixture@127.0.0.1:1/malm');
vi.spyOn(pool, 'transaction').mockResolvedValue({ rows: [] });

const setup = async () => {
  const config = providerControllerConfig({
    CONTROLLER_STATE_DIRECTORY: await mkdtemp(join(tmpdir(), 'recovery-')),
  });
  const root = controllerAttemptDirectory(config, scope);
  return { config, root };
};

test('the last failed start records "unconfirmed" when the provider could not be checked', async () => {
  const { config, root } = await setup();
  host.facts.mockResolvedValue({
    config,
    root,
    scope,
    row: { task_may_have_started: false, launch_intent: {} },
    fact: { operation: { provider: 'e2b' } },
  });
  host.stop.mockResolvedValue(false);
  await recoverControllerAttempt({ config, pool, startFailures: new Map([[root, 2]]) }, scope);
  expect(host.release).toHaveBeenLastCalledWith(expect.anything(), 'unconfirmed');
});

test('an unchecked earlier start survives the requeue and a later never-launched start records "unconfirmed"', async () => {
  const { config, root } = await setup();
  host.stop.mockResolvedValue(false);
  await mkdir(root, { recursive: true });
  await requeueAttempt(config, pool, scope);
  host.facts.mockResolvedValue({
    config,
    root,
    scope,
    row: { task_may_have_started: false, launch_intent: null },
    fact: null,
  });
  await recoverControllerAttempt({ config, pool, startFailures: new Map() }, scope);
  expect(host.release).toHaveBeenLastCalledWith(expect.anything(), 'unconfirmed');
});
