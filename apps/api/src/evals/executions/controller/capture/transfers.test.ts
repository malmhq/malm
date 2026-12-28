import { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { beforeEach, expect, test, vi } from 'vitest';
import type { ObjectStore } from '@malm/object-storage';

/**
 * The controller's own uid 0 without `CAP_DAC_OVERRIDE` cannot enter a
 * `2000:2000 0700` directory. This fixture enforces that, so a misordered
 * hand-off fails here exactly as it does on the rehearsal host.
 */
vi.mock('node:fs/promises', async () => {
  const { runtimeHostFileSystem } = await import('../runtime-host.fixture.ts');
  return runtimeHostFileSystem();
});

import { stageCapturedFiles } from './transfers.ts';
import { assertRuntimeAccess, runtimeHost } from '../runtime-host.fixture.ts';

const host = runtimeHost();

const reset = () => {
  host.reset();
  host.seed('/rt', 'directory', { mode: 0o750 });
  host.seed('/rt/target', 'directory', { mode: 0o700 });
};

const store: ObjectStore = {
  readVerified: () => Promise.resolve(Readable.from([Buffer.from('hello')])),
  writeStaging: () => Promise.reject(new Error('unexpected staging write')),
  verify: () => Promise.reject(new Error('unexpected verify')),
  seal: () => Promise.reject(new Error('unexpected seal')),
  deleteStaging: () => Promise.resolve(),
  putJson: () => Promise.reject(new Error('unexpected put')),
  readJson: () => Promise.reject(new Error('unexpected read')),
  close: () => undefined,
};

const transfer = () => ({
  prefix: 'execution',
  staging: 'saved',
  grant: vi.fn(() => Promise.resolve()),
});
const files = (name: string) => [{ path: `files/${name}.txt`, bytes: 5, sha256: '0'.repeat(64) }];

beforeEach(reset);

test('a retry over a tree an earlier attempt handed over reclaims it before writing', async () => {
  await stageCapturedFiles({
    store,
    bucket: 'bucket',
    transfer: transfer(),
    directory: '/rt/target',
    files: files('first'),
    signal: new AbortController().signal,
  });
  // An earlier attempt handed the tree to the runtime user.
  for (const path of ['/rt/target', '/rt/target/files', '/rt/target/files/first.txt']) {
    const entry = host.at(path);
    if (entry) {
      entry.uid = 2000;
      if (entry.kind === 'directory') {
        entry.mode = 0o700;
      }
    }
  }
  // The sealed tree is opaque to the controller. A staged retry must reclaim it
  // before touching a child path.
  expect(() =>
    assertRuntimeAccess((path) => host.at(path), '/rt/target/files', {
      uid: 0,
      need: { enter: true },
    }),
  ).toThrow(/EACCES/u);

  await expect(
    stageCapturedFiles({
      store,
      bucket: 'bucket',
      transfer: transfer(),
      directory: '/rt/target',
      files: files('second'),
      signal: new AbortController().signal,
    }),
  ).resolves.toBeUndefined();

  expect(host.at('/rt/target')?.uid).toBe(0);
  expect(host.at('/rt/target/files/second.txt')?.kind).toBe('file');
});

test('copies sixteen at once under one grant and starts no group after a failure', async () => {
  let open = 0;
  let most = 0;
  let reads = 0;
  const slow: ObjectStore = {
    ...store,
    readVerified: async () => {
      reads++;
      const first = reads === 1;
      most = Math.max(most, ++open);
      await setImmediate();
      open--;
      if (first) {
        throw new Error('lost object');
      }
      return Readable.from([Buffer.from('hello')]);
    },
  };
  const granted = transfer();
  await expect(
    stageCapturedFiles({
      store: slow,
      bucket: 'bucket',
      transfer: granted,
      directory: '/rt/target',
      files: Array.from({ length: 17 }, (_, index) => files(String(index))).flat(),
      signal: new AbortController().signal,
    }),
  ).rejects.toThrow('lost object');
  expect(granted.grant.mock.calls).toStrictEqual([[80, 16]]);
  expect({ most, reads, open }).toStrictEqual({ most: 16, reads: 16, open: 0 });
});
