import { constants } from 'node:fs';
import { open, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { inputPathSchema } from '@malm/eval-contracts';
import { InvariantError } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';

const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;

const capturePathParts = (directory: string, path: string) => {
  inputPathSchema.parse(path.startsWith('files/') ? path.slice('files/'.length) : path);
  if (resolve(directory) !== directory) {
    throw new InvariantError('Capture directory must be an absolute normalized path.');
  }
  const parts = [...directory.split('/').filter(Boolean), ...path.split('/')];
  const name = parts.pop();
  if (!name) {
    throw new InvariantError('Capture file name is missing.');
  }
  return { parts, name };
};

/** Descriptor-relative lookups cannot follow paths outside the captured inventory. */
export const openCaptureFile = async (directory: string, path: string, bytes: number) => {
  const { parts, name } = capturePathParts(directory, path);
  let parent = await open('/', directoryFlags);
  try {
    for (const part of parts) {
      const next = await open(`/proc/self/fd/${String(parent.fd)}/${part}`, directoryFlags);
      await parent.close();
      parent = next;
    }
    const file = await open(
      `/proc/self/fd/${String(parent.fd)}/${name}`,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = await file.stat();
      if (!info.isFile() || info.nlink !== 1 || info.size !== bytes) {
        throw new InvariantError('Capture file differs from its declared inventory.');
      }
      return file;
    } catch (error) {
      await file.close();
      throw error;
    }
  } finally {
    await parent.close();
  }
};

/** Makes a sealed capture's read-only folders writable again, so that it can be deleted. */
export const unsealCaptureTree = async (path: string): Promise<void> => {
  const handle = await open(path, directoryFlags).catch((error: unknown) => {
    if (errorCode(error) === 'ENOENT') {
      return null;
    }
    throw error;
  });
  if (!handle) {
    return;
  }
  try {
    await handle.chmod(0o700);
  } finally {
    await handle.close();
  }
  for (const entry of await readdir(path, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      await unsealCaptureTree(join(path, entry.name));
    }
  }
};
