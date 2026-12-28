import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test, vi } from 'vitest';
import { sha256 } from '@malm/contracts';
import { analysisCheckpointSchema } from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';

// The real reader walks Linux descriptor paths; this test is about how uploads are scheduled.
vi.mock('../../executions/controller/capture/files.ts', () => ({
  openCaptureFile: (_directory: string, path: string) =>
    Promise.resolve({
      createReadStream: () => Readable.from([]),
      readFile: () => Promise.resolve(Buffer.from(bodies.get(path) ?? '')),
      close: () => Promise.resolve(),
    }),
}));

import { publishAnalysisOutput } from './output.ts';

/** What each captured path holds on disk. */
const bodies = new Map<string, string>();

const unused = () => Promise.reject(new Error('unexpected storage call'));

/** Storage where every upload takes a while, as remote storage does. */
const slowStore = () => {
  const seen = { open: 0, most: 0, written: 0 };
  const store: ObjectStore = {
    writeStaging: async (input, source) => {
      seen.most = Math.max(seen.most, ++seen.open);
      source.resume();
      await delay(20);
      seen.open--;
      seen.written++;
      return input;
    },
    seal: (input) => Promise.resolve(input),
    putJson: (reference, value) => {
      const body = Buffer.from(JSON.stringify(value));
      return Promise.resolve({ ...reference, sha256: sha256(body), bytes: body.length });
    },
    verify: unused,
    deleteStaging: unused,
    readJson: unused,
    readVerified: unused,
    close: () => undefined,
  };
  return { store, seen };
};

const signal = () => new AbortController().signal;

const manifestOf = (files: Array<{ path: string; bytes: number; sha256: string }>) => {
  const id = '00000000-0000-7000-8000-000000000001';
  return analysisCheckpointSchema.parse({
    protocol: 'evaluation_analysis_v1',
    org_id: id,
    evaluation_id: id,
    execution_id: id,
    analysis_id: id,
    source_request_id: id,
    source_sha256: 'a'.repeat(64),
    input_sha256: 'b'.repeat(64),
    settings_sha256: 'c'.repeat(64),
    status: 'completed',
    files,
  });
};

/** Files whose content is `bodies.get(path)`; equal bodies have equal hashes. */
const captured = (count: number, bodyOf = (index: number) => `body ${String(index)}`) =>
  Array.from({ length: count }, (_, index) => {
    const path = `file-${String(index)}.txt`;
    const body = bodyOf(index);
    bodies.set(path, body);
    return { path, bytes: body.length, sha256: sha256(Buffer.from(body)) };
  });

const publish = (
  store: ObjectStore,
  files: ReturnType<typeof captured>,
  grant: (bytes: number, operations: number) => Promise<void> = () => Promise.resolve(),
) =>
  publishAnalysisOutput({
    store,
    bucket: 'bucket',
    prefix: 'analysis',
    output: { directory: '/output', manifest: manifestOf(files) },
    grant,
    signal: signal(),
  });

test('publishes a large analysis several files at a time, each distinct content once', async () => {
  // 40 files of which the last two repeat the first content, as identical evidence does.
  const files = captured(40, (index) => `body ${String(index < 38 ? index : 0)}`);
  const { store, seen } = slowStore();
  const grants: number[][] = [];
  await publish(store, files, (bytes, operations) => {
    grants.push([bytes, operations]);
    return Promise.resolve();
  });
  expect(seen).toStrictEqual({ open: 0, most: 16, written: 38 });
  // One database grant per group of files, then one for the manifest.
  expect(grants.map(([, operations]) => operations)).toStrictEqual([80, 80, 30, 2]);
});

test('publications running at once share one bound on open uploads', async () => {
  const { store, seen } = slowStore();
  const files = captured(20);
  await Promise.all(Array.from({ length: 8 }, () => publish(store, files)));
  expect(seen).toStrictEqual({ open: 0, most: 16, written: 160 });
});

test('a file that repeats another hash is still checked before anything is sent', async () => {
  const { store, seen } = slowStore();
  const files = captured(2, () => 'same');
  bodies.set('file-1.txt', 'lies');
  await expect(publish(store, files)).rejects.toThrow('Captured file bytes changed.');
  expect(seen.written).toBe(0);
});
