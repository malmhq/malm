import type { Stats } from 'node:fs';
import { lchown, lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';

const runtimeUid = 2000;
const controllerUid = 0;
const privateDirectoryMode = 0o700;
// Hosts without the controller's uid-0 setup (tests, a developer's machine) own
// their state directories as the process user.
const processUid = process.getuid?.() ?? controllerUid;

/**
 * The local controller runs as uid 0 without DAC_OVERRIDE, so a directory owned by 2000 is opaque
 * to it even though the process is root.
 */
export class RuntimeDirectoryError extends Error {
  readonly code: string;
  readonly path: string;

  constructor(code: string, path: string, detail: string) {
    super(`${code}: ${detail} (${path})`);
    this.name = 'RuntimeDirectoryError';
    this.code = code;
    this.path = path;
  }
}

const redirected = (path: string) =>
  new RuntimeDirectoryError('RUNTIME_DIRECTORY_REDIRECTED', path, 'path is not a directory');
const notOwned = (path: string, uid: number) =>
  new RuntimeDirectoryError(
    'RUNTIME_DIRECTORY_NOT_OWNED',
    path,
    `directory is owned by ${String(uid)}`,
  );
const notPrivate = (path: string, mode: number) =>
  new RuntimeDirectoryError(
    'RUNTIME_DIRECTORY_NOT_PRIVATE',
    path,
    `runtime directory mode ${mode.toString(8)} is not 0700`,
  );
const hardLinked = (path: string) =>
  new RuntimeDirectoryError(
    'RUNTIME_DIRECTORY_HARDLINKED',
    path,
    'runtime file has more than one link',
  );

const optionalLstat = async (path: string) =>
  lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  });

const assertDirectory = (info: Stats, path: string) => {
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw redirected(path);
  }
};

/**
 * Refuse anything but 2000:2000 0700. `lchown` never follows a symlink planted after `lstat`, and
 * callers reclaim only once the runtime is stopped.
 */
export const reclaimDirectoryFromRuntime = async (directory: string) => {
  const info = await optionalLstat(directory);
  if (!info) {
    return false;
  }
  assertDirectory(info, directory);
  if (info.uid === controllerUid || info.uid === processUid) {
    return false;
  }
  if (info.uid !== runtimeUid) {
    throw notOwned(directory, info.uid);
  }
  if ((info.mode & 0o777) !== privateDirectoryMode) {
    throw notPrivate(directory, info.mode & 0o777);
  }
  await lchown(directory, controllerUid, runtimeUid);
  return true;
};

const assertTreeOwner = (path: string, info: Stats) => {
  if (info.uid === runtimeUid || info.uid === controllerUid || info.uid === processUid) {
    return;
  }
  throw notOwned(path, info.uid);
};

const reclaimEntry = async (directory: string, entry: { name: string }) => {
  const path = join(directory, entry.name);
  const nested = await lstat(path);
  if (nested.isSymbolicLink()) {
    return;
  }
  if (nested.isDirectory()) {
    await reclaimTreeFromRuntime(path);
    return;
  }
  if (!nested.isFile()) {
    return;
  }
  assertTreeOwner(path, nested);
  if (nested.uid !== runtimeUid) {
    return;
  }
  if (nested.nlink > 1) {
    throw hardLinked(path);
  }
  await lchown(path, controllerUid, runtimeUid);
};

/**
 * Symlinks, FIFOs and sockets are never followed or re-owned; modes never change. A multi-link
 * file is refused: a planted hardlink would re-own another's file.
 */
export const reclaimTreeFromRuntime = async (directory: string) => {
  const info = await optionalLstat(directory);
  if (!info) {
    return;
  }
  assertDirectory(info, directory);
  assertTreeOwner(directory, info);
  if (info.uid === runtimeUid) {
    if (info.mode & 0o022) {
      throw new RuntimeDirectoryError(
        'RUNTIME_DIRECTORY_INSECURE',
        directory,
        'runtime directory is group- or other-writable',
      );
    }
    await lchown(directory, controllerUid, runtimeUid);
  }
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    await reclaimEntry(directory, entry);
  }
};
