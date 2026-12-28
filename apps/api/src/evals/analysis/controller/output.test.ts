import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { expect, test, vi } from 'vitest';
import { sha256 } from '@malm/contracts';
import { analysisCheckpointSchema } from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';

// The real reader walks Linux descriptor paths; this test is about how uploads are scheduled.
vi.mock('../../executions/controller/capture/files.ts', () => ({
  openCaptureFile: () =>
    Promise.resolve({
      createReadStream: () => Readable.from([]),
      close: () => Promise.resolve(),
    }),
}));

import { publishAnalysisOutput } from './output.ts';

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

test('publishes a large analysis several files at a time, each distinct content once', async () => {
  // 40 files of which the last two repeat the first content, as identical evidence does.
  const files = Array.from({ length: 40 }, (_, index) => ({
    path: `file-${String(index)}.txt`,
    bytes: 5,
    sha256: String(index < 38 ? index : 0).padStart(64, '0'),
  }));
  const id = '00000000-0000-7000-8000-000000000001';
  const manifest = analysisCheckpointSchema.parse({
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
  const { store, seen } = slowStore();
  const grants: number[][] = [];
  await publishAnalysisOutput({
    store,
    bucket: 'bucket',
    prefix: 'analysis',
    output: { directory: '/output', manifest },
    grant: (bytes, operations) => {
      grants.push([bytes, operations]);
      return Promise.resolve();
    },
    signal: new AbortController().signal,
  });
  expect(seen).toStrictEqual({ open: 0, most: 16, written: 38 });
  // One database grant per group of files, then one for the manifest.
  expect(grants.map(([, operations]) => operations)).toStrictEqual([80, 80, 30, 2]);
});
