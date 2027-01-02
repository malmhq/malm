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

test('a requeue stops only the review scratch folders, whatever else a review saved', async () => {
  state = await mkdtemp(join(tmpdir(), 'malm-controller-'));
  const root = join(state, 'saved');
  const scratch = (id: number) =>
    `malm-review-attempt-00000000-0000-4000-8000-00000000000${String(id)}-aB3xY9`;
  const directories = [
    // A saved review keeps its scratch under its trial, an analysis under its own root.
    join('trial', 'review-scratch', scratch(1)),
    join('review-scratch', scratch(2)),
    // What a reviewer can write: the right name in its own logs, or a near miss beside them.
    join('trial', 'runtime', 'logs', scratch(3)),
    join('trial', 'review-scratch', scratch(1), 'review', 'review-scratch', scratch(4)),
    join('trial', 'review-scratch', 'malm-review-attempt-x'),
  ];
  for (const directory of directories) {
    await mkdir(join(root, directory), { recursive: true });
  }
  await writeFile(join(root, 'trial', 'review-scratch', scratch(5)), '');
  host.kill.mockResolvedValue(true);

  await stopProviderReviews(providerControllerConfig({ CONTROLLER_STATE_DIRECTORY: state }), root);

  expect(
    host.kill.mock.calls.map(([, request]: { sandboxId: string }[]) => request?.sandboxId).sort(),
  ).toStrictEqual([scratch(1), scratch(2)]);
});
