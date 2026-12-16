import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test, vi } from 'vitest';
import { providerControllerConfig } from '../config.fixture.ts';
import { stopProviderReviews } from './provider.ts';

const host = vi.hoisted(() => ({ find: vi.fn(), kill: vi.fn() }));
vi.mock('../sandbox/provider-control.ts', () => ({
  providerControl: { find: host.find, kill: host.kill },
}));

let state = '';
afterEach(async () => {
  vi.resetAllMocks();
  await rm(state, { recursive: true, force: true });
});

test('a requeue with a generic provider preparation record skips find and kill and removes the key', async () => {
  state = await mkdtemp(join(tmpdir(), 'malm-controller-'));
  const keyFile = join(state, 'provider-key');
  await writeFile(keyFile, 'provider-secret');
  const root = join(state, 'preparation');
  await mkdir(root);
  await writeFile(
    join(root, 'provider-preparation.json'),
    JSON.stringify({ provider: 'modal', labels: { 'malm.io/trial': 'prep' }, key_file: keyFile }),
  );

  await stopProviderReviews(providerControllerConfig({ CONTROLLER_STATE_DIRECTORY: state }), root);

  expect(host.find).not.toHaveBeenCalled();
  expect(host.kill).not.toHaveBeenCalled();
  await expect(access(keyFile)).rejects.toThrow();
});
