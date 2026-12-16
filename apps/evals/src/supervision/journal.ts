import { mkdir, lstat } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { errorCode } from '@malm/os-compat';
import { syncDirectory } from '../storage/io/atomic-file.ts';
import { InvariantError } from '@malm/contracts';
import { EvaluationError } from '../execution/errors.ts';
import { supervisionErrors } from './errors.ts';

const createDirectoryPart = async (parent: string, current: string) => {
  try {
    await mkdir(current, { mode: 0o700 });
    await syncDirectory(parent);
  } catch (error) {
    if (errorCode(error) !== 'EEXIST') {
      throw error;
    }
  }
};

const assertPrivateDirectory = async (path: string) => {
  const metadata = await lstat(path);
  if (
    !metadata.isDirectory() ||
    metadata.isSymbolicLink() ||
    metadata.uid !== process.getuid?.() ||
    (metadata.mode & 0o077) !== 0
  ) {
    throw new EvaluationError(supervisionErrors.workerDirectoryNotPrivate());
  }
};

export const durableDirectory = async (directory: string, root = '/var/lib/malm/work') => {
  const suffix = relative(root, directory);
  if (isAbsolute(suffix) || suffix.split('/').includes('..')) {
    throw new InvariantError('Worker directory escapes its private root.');
  }
  let current = root;
  for (const part of ['', ...suffix.split('/').filter(Boolean)]) {
    if (part) {
      const parent = current;
      current = join(current, part);
      await createDirectoryPart(parent, current);
    }
    await assertPrivateDirectory(current);
    await syncDirectory(current);
  }
};
