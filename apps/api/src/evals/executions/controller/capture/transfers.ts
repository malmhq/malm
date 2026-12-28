import { constants } from 'node:fs';
import { mkdir, open, lstat, link, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import type { z } from 'zod';
import { InvariantError, sha256 } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { checkpointFileSchema } from '@malm/eval-contracts';
import { openCaptureFile } from './files.ts';
import { reclaimTreeFromRuntime } from '../runtime-directory.ts';

type CheckpointFile = z.infer<typeof checkpointFileSchema>;
type Transfer = {
  prefix: string;
  staging: string;
  grant: (bytes: number, operations: number) => Promise<void>;
};
type Request = {
  store: ObjectStore;
  bucket: string;
  transfer: Transfer;
  directory: string;
  signal: AbortSignal;
};

const ensurePrivateDirectory = async (directory: string) => {
  await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') {
      throw error;
    }
  });
  const owner = await lstat(directory);
  if (
    !owner.isDirectory() ||
    owner.isSymbolicLink() ||
    ![0, 2000].includes(owner.uid) ||
    owner.mode & 0o077
  ) {
    throw new InvariantError('Saved source staging is not privately owned.');
  }
};

const verifyStagedFile = async (directory: string, file: CheckpointFile) => {
  const source = await openCaptureFile(directory, file.path, file.bytes);
  try {
    if (sha256(await source.readFile()) !== file.sha256) {
      throw new InvariantError('Previously staged source bytes changed.');
    }
  } finally {
    await source.close();
  }
};

const syncDirectory = async (path: string) => {
  const folder = await open(
    path,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    await folder.sync();
  } finally {
    await folder.close();
  }
};

const writePending = async (
  request: Request & { file: CheckpointFile },
  pending: string,
  target: string,
) => {
  const { store, bucket, transfer, signal, file } = request;
  const output = await open(
    pending,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o440,
  );
  try {
    const source = await store.readVerified(
      { bucket, key: `${transfer.prefix}/objects/${file.sha256}`, ...file },
      signal,
    );
    try {
      await output.writeFile(source, { signal });
    } finally {
      source.destroy();
    }
    await output.chown(0, 2000);
    await output.sync();
    await link(pending, target);
    await syncDirectory(dirname(target));
  } finally {
    await output.close();
    await unlink(pending);
  }
};

/** Whether a file still needs its copy; an earlier attempt's copy is verified instead. */
const needsCopy = async (request: Request, file: CheckpointFile) => {
  request.signal.throwIfAborted();
  const target = join(request.directory, file.path);
  await mkdir(dirname(target), { mode: 0o700, recursive: true });
  const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') {
      throw error;
    }
    return null;
  });
  if (existing) {
    await verifyStagedFile(request.directory, file);
  }
  return !existing;
};

const copyFile = async (request: Request, file: CheckpointFile) => {
  const target = join(request.directory, file.path);
  const pending = join(dirname(target), '.saved-input-' + randomUUID() + '.pending');
  await writePending({ ...request, file }, pending, target);
};

/** Each transfer takes several round trips to storage, so a group moves together. */
export const copiesAtOnce = 16;

/**
 * Copy one group at once under a single grant, so transfers still use one database connection.
 * Every started copy settles before the first failure is thrown.
 */
const stageGroup = async (request: Request, group: CheckpointFile[]) => {
  const missing: CheckpointFile[] = [];
  for (const file of group) {
    if (await needsCopy(request, file)) {
      missing.push(file);
    }
  }
  if (!missing.length) {
    return;
  }
  await request.transfer.grant(
    missing.reduce((bytes, file) => bytes + file.bytes, 0),
    missing.length,
  );
  const copies = await Promise.allSettled(missing.map((file) => copyFile(request, file)));
  const failed = copies.find((copy) => copy.status === 'rejected');
  if (failed) {
    throw failed.reason;
  }
};

export const stageCapturedFiles = async (request: Request & { files: CheckpointFile[] }) => {
  await ensurePrivateDirectory(request.directory);
  // A crashed attempt may have handed this tree to the runtime already. Take it
  // back before creating anything inside it; callers seal it again before a child
  // runs.
  await reclaimTreeFromRuntime(request.directory);
  for (let start = 0; start < request.files.length; start += copiesAtOnce) {
    await stageGroup(request, request.files.slice(start, start + copiesAtOnce));
  }
};

export const uploadCapturedFile = async (request: Request & { file: CheckpointFile }) => {
  const { store, bucket, transfer, directory, file, signal } = request;
  const prefix = transfer.prefix;
  const staging = `${prefix}/staging/${transfer.staging}/${file.sha256}`;
  const handle = await openCaptureFile(directory, file.path, file.bytes);
  try {
    await transfer.grant(file.bytes * 2, 2);
    await store.writeStaging(
      { bucket, key: staging, ...file },
      handle.createReadStream({ autoClose: false }),
      signal,
    );
  } finally {
    await handle.close();
  }
  await transfer.grant(file.bytes * 3, 3);
  await store.seal({ bucket, key: `${prefix}/objects/${file.sha256}`, ...file }, staging, signal);
};

/**
 * Upload many files several at once, since each takes several round trips to storage. One grant
 * covers a group, so the database is asked once per group. Identical contents share one object, so
 * each is sent once. Every started upload settles before the first failure is thrown.
 */
export const uploadCapturedFiles = async (request: Request & { files: CheckpointFile[] }) => {
  const files = [...new Map(request.files.map((file) => [file.sha256, file])).values()];
  const granted = { ...request.transfer, grant: () => Promise.resolve() };
  for (let start = 0; start < files.length; start += copiesAtOnce) {
    request.signal.throwIfAborted();
    const group = files.slice(start, start + copiesAtOnce);
    // Staging moves a file twice and sealing three times.
    await request.transfer.grant(
      group.reduce((bytes, file) => bytes + file.bytes * 5, 0),
      group.length * 5,
    );
    const uploads = await Promise.allSettled(
      group.map((file) => uploadCapturedFile({ ...request, transfer: granted, file })),
    );
    const failed = uploads.find((upload) => upload.status === 'rejected');
    if (failed) {
      throw failed.reason;
    }
  }
};
