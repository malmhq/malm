import { EvaluationError } from '../../execution/errors.ts';
import { sourceErrors } from '../source-errors.ts';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, writeFile } from 'node:fs/promises';
import { excludedFromSnapshot } from '@malm/eval-contracts';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';

type Snapshot = {
  project: string;
  destination: string | undefined;
  files: Map<string, { path: string; sha256: string; executable: boolean }>;
  skipped: Set<string>;
};

const assertDestinationOutside = async (project: string, destination: string) => {
  const target = join(await realpath(dirname(destination)), basename(destination));
  const path = relative(project, target);
  if (path === '' || (path !== '..' && !path.startsWith('../') && !isAbsolute(path))) {
    throw new EvaluationError(sourceErrors.storageInsideProject());
  }
};

/** Whether `path` is excluded and skipped; an explicitly selected excluded path is refused. */
const skipExcluded = (snapshot: Snapshot, path: string, explicitlyIncluded: boolean) => {
  if (!path.split('/').some(excludedFromSnapshot)) {
    return false;
  }
  if (explicitlyIncluded) {
    throw new EvaluationError(sourceErrors.includeSelectsExcluded(path));
  }
  snapshot.skipped.add(path);
  return true;
};

// Check every component, including parents of an explicitly selected file.
const assertNoSymlinkComponents = async (project: string, path: string) => {
  const segments = path.split('/');
  for (let index = 1; index <= segments.length; index += 1) {
    const part = segments.slice(0, index).join('/');
    const info = await lstat(join(project, part)).catch(() => {
      throw new EvaluationError(sourceErrors.projectPathUnreadable(part, project));
    });
    if (info.isSymbolicLink()) {
      throw new EvaluationError(sourceErrors.projectPathSymlink(part));
    }
  }
};

const readProjectFile = async (absolute: string) => {
  const file = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return await file.readFile();
  } finally {
    await file.close();
  }
};

const copyFile = async (snapshot: Snapshot, path: string, mode: number) => {
  const absolute = join(snapshot.project, path);
  const bytes = await readProjectFile(absolute);
  if (bytes.subarray(0, 80).toString().startsWith('version https://git-lfs.github.com/spec/v1')) {
    throw new EvaluationError(sourceErrors.projectFileLfs(path));
  }
  const executable = (mode & 0o111) !== 0;
  snapshot.files.set(path, {
    path,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    executable,
  });
  if (snapshot.destination) {
    const target = join(snapshot.destination, path);
    await mkdir(dirname(target), { recursive: true, mode: 0o700 });
    await writeFile(target, bytes, { mode: executable ? 0o755 : 0o644 });
  }
};

const visit = async (
  snapshot: Snapshot,
  path: string,
  explicitlyIncluded: boolean,
): Promise<void> => {
  if (skipExcluded(snapshot, path, explicitlyIncluded)) {
    return;
  }
  await assertNoSymlinkComponents(snapshot.project, path);
  const absolute = join(snapshot.project, path);
  const info = await lstat(absolute);
  if (info.isDirectory()) {
    for (const name of (await readdir(absolute)).sort()) {
      await visit(snapshot, `${path}/${name}`, false);
    }
    return;
  }
  if (!info.isFile()) {
    throw new EvaluationError(sourceErrors.projectInputNotFile(path));
  }
  if (!snapshot.files.has(path)) {
    await copyFile(snapshot, path, info.mode);
  }
};

const assertIncludePath = (path: string) => {
  if (
    !path ||
    /[\\\0]/u.test(path) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new EvaluationError(sourceErrors.includePathInvalid(path));
  }
};

/**
 * Read only explicitly selected files, or every non-excluded file when `include` is
 * omitted. The same byte stream is hashed and copied.
 */
export const snapshotProject = async (
  root: string,
  include: string[] | undefined,
  destination?: string,
) => {
  const project = await realpath(root).catch(() => {
    throw new EvaluationError(sourceErrors.projectDirectoryUnreadable(root));
  });
  if (destination) {
    await assertDestinationOutside(project, destination);
  }
  const snapshot: Snapshot = { project, destination, files: new Map(), skipped: new Set() };
  for (const path of include ?? (await readdir(project)).sort()) {
    assertIncludePath(path);
    await visit(snapshot, path, include !== undefined);
  }
  if (!snapshot.files.size) {
    throw new EvaluationError(sourceErrors.includeSelectedNothing());
  }
  const manifest = [...snapshot.files.values()].sort((a, b) => a.path.localeCompare(b.path));
  return {
    sha256: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'),
    files: manifest,
    excluded: [...snapshot.skipped].sort(),
  };
};
