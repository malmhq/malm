import { constants } from 'node:fs';
import type { Stats } from 'node:fs';
import { open } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname, basename } from 'node:path';
import { canonicalJson, toJsonValue, parseJson, sha256 } from '@malm/contracts';
import type { z } from 'zod';
import { durableDirectory } from '../journal.ts';
import { anchored } from '../capture/files.ts';
import { EvaluationError } from '../../execution/errors.ts';
import { supervisionErrors } from '../errors.ts';

// An invocation includes both the frozen assignment and its saved checkpoint.
const limit = 4 * 1024 ** 2;
const openSealedFile = (directory: FileHandle, path: string) =>
  open(
    `/proc/self/fd/${String(directory.fd)}/${basename(path)}`,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(async (error: Error) => {
    await directory.close();
    throw error;
  });

const assertSealed = (before: Stats, uid: number | undefined) => {
  if (
    !before.isFile() ||
    before.uid !== uid ||
    (before.mode & 0o777) !== 0o400 ||
    before.size > limit
  ) {
    throw new EvaluationError(supervisionErrors.controllerEvidenceNotSealed());
  }
};

const assertUnchanged = (before: Stats, after: Stats, length: number) => {
  if (
    length !== before.size ||
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs ||
    before.ctimeMs !== after.ctimeMs ||
    before.mode !== after.mode ||
    before.uid !== after.uid
  ) {
    throw new EvaluationError(supervisionErrors.controllerEvidenceChanged());
  }
};

const readSealedBytes = async (file: FileHandle, uid: number | undefined) => {
  const before = await file.stat();
  assertSealed(before, uid);
  const body = Buffer.alloc(before.size + 1);
  let length = 0;
  while (length < body.length) {
    const { bytesRead } = await file.read(body, length, body.length - length, length);
    if (!bytesRead) {
      break;
    }
    length += bytesRead;
  }
  const after = await file.stat();
  assertUnchanged(before, after, length);
  return body.subarray(0, length);
};

const assertPrivateDirectory = async (directory: FileHandle) => {
  const metadata = await directory.stat();
  const uid = process.getuid?.();
  if (metadata.uid !== uid || metadata.mode & 0o077) {
    await directory.close();
    throw new EvaluationError(supervisionErrors.controllerDirectoryNotPrivate());
  }
  return uid;
};

export const readControllerFile = async <T extends z.ZodType>(path: string, schema: T) => {
  const directory = await anchored(dirname(path));
  const uid = await assertPrivateDirectory(directory);
  const file = await openSealedFile(directory, path);
  try {
    const bytes = await readSealedBytes(file, uid);
    return { value: schema.parse(parseJson(bytes.toString('utf8'))), bytes, sha256: sha256(bytes) };
  } finally {
    await file.close();
    await directory.close();
  }
};
export const sealControllerFile = async <T extends z.ZodType<object>>(
  path: string,
  schema: T,
  input: z.input<T>,
) => {
  const value: z.infer<T> = schema.parse(input),
    body = canonicalJson(toJsonValue(value));
  if (body.bytes.length > limit) {
    throw new EvaluationError(supervisionErrors.controllerEvidenceOversized());
  }
  await durableDirectory(dirname(path));
  const directory = await anchored(dirname(path));
  try {
    const file = await open(
      `/proc/self/fd/${String(directory.fd)}/${basename(path)}`,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await file.writeFile(body.bytes);
      await file.chmod(0o400);
      await file.sync();
    } finally {
      await file.close();
    }
    await directory.sync();
  } finally {
    await directory.close();
  }
  return readControllerFile(path, schema);
};
