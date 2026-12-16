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

const stageFile = async (request: Request, file: CheckpointFile) => {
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
    return;
  }
  await request.transfer.grant(file.bytes, 1);
  const pending = join(dirname(target), '.saved-input-' + randomUUID() + '.pending');
  await writePending({ ...request, file }, pending, target);
};

export const stageCapturedFiles = async (request: Request & { files: CheckpointFile[] }) => {
  await ensurePrivateDirectory(request.directory);
  // A crashed attempt may have handed this tree to the runtime already. Take it
  // back before creating anything inside it; callers seal it again before a child
  // runs.
  await reclaimTreeFromRuntime(request.directory);
  for (const file of request.files) {
    await stageFile(request, file);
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
