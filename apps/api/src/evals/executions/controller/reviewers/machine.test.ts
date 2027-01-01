import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type * as ModelSecret from '../model-secret.ts';
import type * as ProviderProfile from '../sandbox/provider-profile.ts';
import { openDatabase } from '../../../../database/connection.ts';
import { providerControllerConfig } from '../config.fixture.ts';
import { closeReviewMachines, joinReviewMachine, sweepReviewMachines } from './machine.ts';
import { stopProviderReviews } from './provider.ts';

const host = vi.hoisted(() => ({
  find: vi.fn<(config: unknown, request: { labels: Record<string, string> }) => Promise<unknown>>(),
  kill: vi.fn<() => Promise<boolean>>(),
  credentials: vi.fn<() => Promise<Record<string, string>>>(),
}));
vi.mock('../sandbox/provider-control.ts', () => ({
  providerControl: { find: host.find, kill: host.kill },
}));
vi.mock('../sandbox/selection.ts', () => ({
  readControllerSandboxSelection: () => Promise.resolve({ provider: 'e2b', secret: 'e2b' }),
}));
vi.mock('../sandbox/provider-profile.ts', async (original) => ({
  ...(await original<typeof ProviderProfile>()),
  readSandboxCredentials: host.credentials,
}));
vi.mock('../sandbox/model-secret.ts', () => ({
  ensureProviderModelSecret: () => Promise.resolve('malm-model-secret'),
}));
vi.mock('../model-secret.ts', async (original) => ({
  ...(await original<typeof ModelSecret>()),
  controllerModelSecret: () => Promise.resolve({ provider: 'anthropic' }),
}));

let state = '';
let config = providerControllerConfig();
const pool = openDatabase('postgresql://fixture@127.0.0.1:1/malm');
const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

beforeEach(async () => {
  state = await mkdtemp(join(tmpdir(), 'malm-machine-'));
  const helper = join(state, 'helper');
  // Stands in for the sealed helper: it is ready at once and ends when its stdin does.
  await writeFile(
    helper,
    `#!/bin/sh\necho "start $$" >>'${state}/helpers'\necho ready\ncat >/dev/null\necho "end $$" >>'${state}/helpers'\n`,
    { mode: 0o700 },
  );
  config = providerControllerConfig({
    CONTROLLER_STATE_DIRECTORY: state,
    CONTROLLER_PYTHON: helper,
  });
  host.credentials.mockResolvedValue({ E2B_API_KEY: 'provider-key' });
  host.find.mockResolvedValue(null);
  host.kill.mockResolvedValue(true);
});
afterEach(async () => {
  await closeReviewMachines(config);
  vi.useRealTimers();
  vi.resetAllMocks();
  await rm(state, { recursive: true, force: true });
});

const joinAs = async ({
  review = 1,
  org = 1,
  run = 1,
  model = 'anthropic/claude-sonnet-5-5',
} = {}) => {
  const directory = join(state, 'saved', String(review));
  await mkdir(directory, { recursive: true });
  const joined = await joinReviewMachine({
    config,
    pool,
    scope: { org_id: id(org), execution_id: id(run) },
    agent: {
      harness: 'claude',
      model,
      host: 'anthropic',
      auth: { kind: 'api-key', key_env: 'ANTHROPIC_API_KEY' },
    },
    provider: 'e2b',
    directory,
    signal: new AbortController().signal,
    failWhenFull: true,
  });
  return { ...joined, directory, socket: joined.sandbox.machine.socket };
};
const helpers = async (word: string) =>
  (await readFile(join(state, 'helpers'), 'utf8').catch(() => ''))
    .split('\n')
    .filter((line) => line.startsWith(word)).length;
const machineFolders = () => readdir(join(state, 'review-machines')).catch(() => []);

test('reviews share a machine only within one organization, run and reviewer', async () => {
  const [first, second] = await Promise.all([joinAs(), joinAs({ review: 2 })]);
  expect(first.sandbox.machine).toStrictEqual({
    socket: second.socket,
    reviews_at_once: 4,
    memory_mb: 4096,
  });
  const others = [
    await joinAs({ review: 3, org: 2 }),
    await joinAs({ review: 4, run: 2 }),
    await joinAs({ review: 5, model: 'anthropic/claude-opus-5-6' }),
  ];
  const sockets = [first, ...others].map(({ socket }) => socket);
  expect(new Set(sockets).size).toBe(4);
  expect(await helpers('start')).toBe(4);
});

test('a machine closes ten seconds after its last review and leaves no key file', async () => {
  const [first, second] = [await joinAs(), await joinAs({ review: 2 })];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await first.cleanup();
  await vi.advanceTimersByTimeAsync(20_000);
  await second.cleanup();
  await vi.advanceTimersByTimeAsync(9000);
  const third = await joinAs({ review: 3 });
  expect(third.socket).toBe(first.socket);
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await helpers('end')).toBe(0);
  await third.cleanup();
  await vi.advanceTimersByTimeAsync(10_000);
  vi.useRealTimers();
  await vi.waitFor(async () => {
    expect(await machineFolders()).toStrictEqual([]);
  });
  expect(await helpers('end')).toBe(1);
  await expect(readFile(join(first.directory, 'control', 'provider-key'))).rejects.toThrow(
    'ENOENT',
  );
  expect((await joinAs({ review: 4 })).socket).not.toBe(first.socket);
});

test('requeueing one review leaves the machine and its other reviews alone', async () => {
  const [cancelled, other] = [await joinAs(), await joinAs({ review: 2 })];
  await cancelled.cleanup();
  await stopProviderReviews(config, join(state, 'saved'));
  expect(host.find).not.toHaveBeenCalled();
  expect(await helpers('end')).toBe(0);
  expect((await joinAs()).socket).toBe(other.socket);
});

test('a helper that dies has its sandbox deleted, and the next review gets a new machine', async () => {
  const first = await joinAs();
  host.find.mockResolvedValue({ sandbox_id: 'left', labels: {} });
  const [line = ''] = (await readFile(join(state, 'helpers'), 'utf8')).split('\n');
  process.kill(Number(line.split(' ')[1]), 'SIGKILL');
  await vi.waitFor(() => {
    expect(host.kill).toHaveBeenCalledTimes(1);
  });
  expect((await joinAs({ review: 2 })).socket).not.toBe(first.socket);
});

test('a sweep deletes what an earlier controller left and keeps open machines', async () => {
  await joinAs();
  const [open = ''] = await machineFolders();
  const left = join(state, 'review-machines', 'left');
  await mkdir(left);
  const keyFile = join(left, 'provider-key');
  await writeFile(keyFile, '{}');
  await writeFile(
    join(left, 'provider-review.json'),
    JSON.stringify({ provider: 'e2b', labels: { 'malm.io/review': 'left' }, key_file: keyFile }),
  );
  host.find.mockResolvedValue({ sandbox_id: 'left', labels: {} });
  host.kill.mockResolvedValueOnce(false);
  await expect(sweepReviewMachines(config)).rejects.toThrow(/did not confirm the kill/u);
  await sweepReviewMachines(config);
  expect(host.find.mock.calls.map(([, { labels }]) => labels)).toStrictEqual([
    { 'malm.io/review': 'left' },
    { 'malm.io/review': 'left' },
  ]);
  expect(await machineFolders()).toStrictEqual([open]);
});

test('a machine that cannot start refuses its reviews and the next one tries again', async () => {
  host.credentials.mockRejectedValueOnce(new Error('The key is invalid.'));
  const refused = await Promise.allSettled([joinAs(), joinAs({ review: 2 })]);
  expect(refused.map(({ status }) => status)).toStrictEqual(['rejected', 'rejected']);
  await joinAs({ review: 3 });
  expect(await helpers('start')).toBe(1);
});
