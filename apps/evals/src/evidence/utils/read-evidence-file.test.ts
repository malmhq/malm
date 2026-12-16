import { mkdtemp, open, mkdir, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { readArtifact, resolveEvidencePath } from './read-evidence-file.ts';

test('an evidence body above 64 MiB is unavailable instead of read into memory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-evidence-size-'));
  onTestFinished(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  await mkdir(join(directory, 'harbor'));
  const target = join(directory, 'harbor/oversized.jsonl');
  const file = await open(target, 'w');
  try {
    await file.truncate(64 * 1024 * 1024 + 1);
  } finally {
    await file.close();
  }
  // An unreadable file proves the size decides before any byte is read.
  await chmod(target, 0o000);
  const source = await readArtifact(directory, 'harbor/oversized.jsonl');
  expect(
    source.status === 'available'
      ? { status: source.status, bytes: source.data.length }
      : { status: source.status, reason: source.reason },
  ).toStrictEqual({ status: 'unavailable', reason: 'too_large' });
});

test('an evidence path outside the execution directory fails with a readable message', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-evidence-outside-'));
  onTestFinished(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  await expect(resolveEvidencePath(directory, '/absolute')).rejects.toThrow('outside_run');
});
