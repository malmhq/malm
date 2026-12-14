import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, test } from 'vitest';

import { inspectDownloadedEvidence } from './evidence.ts';

const withDirectory = async (action: (directory: string) => Promise<void>) => {
  const directory = await mkdtemp(join(tmpdir(), 'sandbox-suite-evidence-'));
  try {
    await action(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

test('a download with no trial directory is incomplete', async () => {
  await withDirectory(async (directory) => {
    expect(await inspectDownloadedEvidence(directory)).toStrictEqual([
      'no trial evidence downloaded',
    ]);
  });
});
