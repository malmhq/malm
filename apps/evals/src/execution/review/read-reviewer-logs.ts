import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { join } from 'node:path';
import { resolveEvidencePath } from '../../evidence/utils/read-evidence-file.ts';
import { EvaluationError } from '../errors.ts';
import { reviewFailures } from './errors.ts';

const lstatIfPresent = (path: string) =>
  lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  });

const assertLogDirectory = async (root: string, directory: string, metadata: Stats) => {
  if (!metadata.isDirectory() || (await resolveEvidencePath(root, 'logs')) !== directory) {
    throw new EvaluationError(reviewFailures.reviewerLogsDirectoryInvalid);
  }
};

const readLogBytes = async (directory: string, name: string, remaining: number) => {
  const file = join(directory, name);
  const entry = await lstat(file);
  if (
    !entry.isFile() ||
    (await resolveEvidencePath(directory, name)) !== file ||
    entry.size > remaining
  ) {
    throw new EvaluationError(reviewFailures.reviewerLogUnsafe);
  }
  return readFile(file);
};

/** Reviewer-written paths are untrusted even after the container exits. */
export const readReviewerLogs = async (review: string) => {
  const root = await realpath(review);
  const directory = join(root, 'logs');
  const metadata = await lstatIfPresent(directory);
  if (!metadata) {
    return [];
  }
  await assertLogDirectory(root, directory, metadata);
  const names = await readdir(directory);
  if (names.length > 128) {
    throw new EvaluationError(reviewFailures.reviewerLogCountExceeded);
  }
  let remaining = 16 * 1024 * 1024;
  const logs: string[] = [];
  for (const name of names.sort()) {
    const bytes = await readLogBytes(directory, name, remaining);
    remaining -= bytes.length;
    if (remaining < 0) {
      throw new EvaluationError(reviewFailures.reviewerLogsExceeded);
    }
    logs.push(bytes.toString('utf8'));
  }
  return logs;
};
