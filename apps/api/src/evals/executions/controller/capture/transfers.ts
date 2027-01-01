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
type Grant = (bytes: number, operations: number) => Promise<void>;
type Transfer = {
  prefix: string;
  staging: string;
  grant: Grant;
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
      throw new InvariantError('Captured file bytes changed.');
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

const copyFile = (request: Request, file: CheckpointFile) =>
  inTransferSlot(async () => {
    const target = join(request.directory, file.path);
    const pending = join(dirname(target), '.saved-input-' + randomUUID() + '.pending');
    await writePending({ ...request, file }, pending, target);
  });

/**
 * Each transfer takes several round trips to storage, so a group moves together. This is also the
 * bound for all transfers in the process: each holds a storage connection, and the client has 50.
 */
export const copiesAtOnce = 16;

let freeSlots = copiesAtOnce;
const waiting: (() => void)[] = [];

/** Run one transfer once fewer than `copiesAtOnce` others are running. */
const inTransferSlot = async <T>(transfer: () => Promise<T>) => {
  if (freeSlots) {
    freeSlots--;
  } else {
    await new Promise<void>((resolve) => waiting.push(resolve));
  }
  try {
    return await transfer();
  } finally {
    // A waiting transfer takes the slot over directly.
    const next = waiting.shift();
    if (next) {
      next();
    } else {
      freeSlots++;
    }
  }
};

/**
 * Charge a whole list at once and return the grant for moving it, which asks the database nothing:
 * a grant for each group of files would wait on the database longer than the copies.
 */
export const chargeOnce = async (
  grant: Grant,
  files: readonly { bytes: number }[],
  movesPerFile = 1,
) => {
  if (files.length) {
    await grant(
      files.reduce((bytes, file) => bytes + file.bytes * movesPerFile, 0),
      files.length * movesPerFile,
    );
  }
  return () => Promise.resolve();
};

/** Every started transfer settles before the first failure is thrown. */
const settleAll = async (transfers: Promise<void>[]) => {
  const failed = (await Promise.allSettled(transfers)).find(
    (transfer) => transfer.status === 'rejected',
  );
  if (failed) {
    throw failed.reason;
  }
};

/** Copy one group at once under a single grant, so transfers still use one database connection. */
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
  await settleAll(missing.map((file) => copyFile(request, file)));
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

/** Read back every listed file's sealed object, in the shared transfer slots; a missing one fails. */
export const verifySealedFiles = async ({
  store,
  bucket,
  prefix,
  files,
  signal,
}: Pick<Request, 'store' | 'bucket' | 'signal'> & { prefix: string; files: CheckpointFile[] }) => {
  for (let start = 0; start < files.length; start += copiesAtOnce) {
    signal.throwIfAborted();
    await settleAll(
      files.slice(start, start + copiesAtOnce).map((file) =>
        inTransferSlot(async () => {
          const key = `${prefix}/objects/${file.sha256}`;
          await store.verify({ bucket, key, ...file }, signal);
        }),
      ),
    );
  }
};

/** Staging moves a file twice and sealing three times. */
export const movesPerUpload = 5;

type Upload = Request & { file: CheckpointFile };

const stagingKey = ({ transfer, file }: Upload) =>
  `${transfer.prefix}/staging/${transfer.staging}/${file.sha256}`;

const stageFile = async (request: Upload) => {
  const { store, bucket, directory, file, signal } = request;
  const handle = await openCaptureFile(directory, file.path, file.bytes);
  try {
    await store.writeStaging(
      { bucket, key: stagingKey(request), ...file },
      handle.createReadStream({ autoClose: false }),
      signal,
    );
  } finally {
    await handle.close();
  }
};

const sealFile = async (request: Upload) => {
  const { store, bucket, transfer, file, signal } = request;
  const key = `${transfer.prefix}/objects/${file.sha256}`;
  await store.seal({ bucket, key, ...file }, stagingKey(request), signal);
};

/**
 * Upload many files several at once under one grant per group, so the database is asked once per
 * group. Identical contents share one object, so each is sent once; every other file that claims
 * the same content is still checked against it, before anything is sent.
 */
export const uploadCapturedFiles = async (request: Request & { files: CheckpointFile[] }) => {
  const distinct = new Map<string, CheckpointFile>();
  for (const file of request.files) {
    if (distinct.has(file.sha256)) {
      await verifyStagedFile(request.directory, file);
    } else {
      distinct.set(file.sha256, file);
    }
  }
  const files = [...distinct.values()];
  for (let start = 0; start < files.length; start += copiesAtOnce) {
    request.signal.throwIfAborted();
    const group = files.slice(start, start + copiesAtOnce);
    await chargeOnce(request.transfer.grant, group, movesPerUpload);
    await settleAll(
      group.map((file) =>
        inTransferSlot(async () => {
          await stageFile({ ...request, file });
          await sealFile({ ...request, file });
        }),
      ),
    );
  }
};
