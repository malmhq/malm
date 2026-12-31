import {
  credentialHeaders,
  withFreshKey,
  apiClientError,
  cliVersionHeaders,
  retryApiRead,
  rejectedApiResponse,
} from '../../client.ts';
import { createHttpClient } from '@malm/http-client';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, mkdir, lstat, readdir, realpath, writeFile } from 'node:fs/promises';
import { errorCode } from '@malm/os-compat';
import { basename, dirname, join, resolve } from 'node:path';
import type { z } from 'zod';
import type { checkpointFileSchema } from '@malm/eval-contracts';
import type { loadAccount } from '../../account.ts';
import { CliError } from '../../../errors.ts';
import { apiKeySchema } from '../../account.schema.ts';

export const downloadReceipt = '.malm-download.json';

type ArtifactAccount = Awaited<ReturnType<typeof loadAccount>>;
type ArtifactDescriptor = z.infer<typeof checkpointFileSchema>;

const artifactUrl = (account: Pick<ArtifactAccount, 'origin' | 'key'>, path: string) => {
  const url = new URL(path, account.origin);
  if (
    url.origin !== account.origin ||
    !path.startsWith('/v1/') ||
    url.hash ||
    url.username ||
    url.password ||
    !apiKeySchema.safeParse(account.key).success
  ) {
    throw apiClientError(
      'ARTIFACT_REQUEST_INVALID',
      'The artifact request origin or path is invalid.',
    );
  }
  return url;
};

const assertArtifactHeaders = (headers: Record<string, unknown>, expected: ArtifactDescriptor) => {
  if (
    headers['content-length'] !== String(expected.bytes) ||
    headers['x-content-sha256'] !== expected.sha256 ||
    (headers['content-encoding'] && headers['content-encoding'] !== 'identity')
  ) {
    throw apiClientError('ARTIFACT_INVALID', 'Artifact headers differ from the frozen manifest.');
  }
};

const consumeArtifactBody = async (
  body: AsyncIterable<unknown>,
  expected: ArtifactDescriptor,
  consume: (chunk: Uint8Array) => Promise<void>,
) => {
  let bytes = 0;
  const hash = createHash('sha256');
  for await (const chunk of body) {
    if (!(chunk instanceof Uint8Array)) {
      throw apiClientError('ARTIFACT_INVALID', 'Invalid artifact stream.');
    }
    bytes += chunk.byteLength;
    if (bytes > expected.bytes) {
      throw apiClientError('ARTIFACT_INVALID', 'Artifact exceeds its byte limit.');
    }
    hash.update(chunk);
    await consume(chunk);
  }
  if (bytes !== expected.bytes || hash.digest('hex') !== expected.sha256) {
    throw apiClientError('ARTIFACT_INVALID', 'Artifact bytes differ from the frozen manifest.');
  }
};

export type ArtifactRead = {
  path: string;
  expected: ArtifactDescriptor;
  consume: (chunk: Uint8Array) => Promise<void>;
  signal: AbortSignal;
};

export const artifactBytes = async (
  account: Pick<ArtifactAccount, 'origin' | 'key'>,
  read: ArtifactRead,
) => {
  const { path, expected, consume, signal } = read;
  const url = artifactUrl(account, path);
  const fetchOnce = async (active: string) => {
    const response = await createHttpClient(account.origin)(url.pathname + url.search, {
      timeoutMs: null,
      signal,
      headers: {
        ...credentialHeaders(active),
        ...cliVersionHeaders(),
        Accept: 'application/octet-stream',
      },
    });
    try {
      if (response.status !== 200) {
        throw await rejectedApiResponse(
          response.status,
          typeof response.headers['retry-after'] === 'string'
            ? response.headers['retry-after']
            : undefined,
          response.body,
        );
      }
      assertArtifactHeaders(response.headers, expected);
      await consumeArtifactBody(response.body, expected, consume);
    } finally {
      response.body.destroy();
    }
  };
  await withFreshKey(
    account.key,
    (active) => retryApiRead(() => fetchOnce(active), signal),
    signal,
  );
};

export const createDownloadDirectory = async (selected: string, paths: string[]) => {
  const path = resolve(selected),
    parent = dirname(path);
  if ((await realpath(parent)) !== parent) {
    throw apiClientError('DOWNLOAD_PATH_INVALID', 'The download parent cannot contain links.');
  }
  if (
    new Set(paths).size !== paths.length ||
    paths.some((value) => paths.some((other) => value !== other && other.startsWith(`${value}/`)))
  ) {
    throw apiClientError('DOWNLOAD_PATH_INVALID', 'Choose a non-conflicting file inventory.');
  }
  await mkdir(path, { mode: 0o700 });
  const target = await lstat(path);
  if (!target.isDirectory() || target.isSymbolicLink() || (await realpath(path)) !== path) {
    throw apiClientError(
      'DOWNLOAD_PATH_INVALID',
      'The download destination must be a new private directory.',
    );
  }
  return path;
};

/** A new folder, or an existing empty one (never a link), left as it is. */
const createOrAcceptEmpty = (path: string, paths: string[]) =>
  createDownloadDirectory(path, paths).catch(async (error: unknown) => {
    if (
      errorCode(error) !== 'EEXIST' ||
      !(await lstat(path)).isDirectory() ||
      (await readdir(path)).length > 0
    ) {
      throw error;
    }
    // The name on disk: a disk that ignores letter case accepts other spellings, the writes do not.
    return realpath(path);
  });

const destinationFailure = (error: unknown, path: string) => {
  if (errorCode(error) === 'EEXIST') {
    return `${path} is not an empty directory, or another download is using it.`;
  }
  return error instanceof Error ? error.message : path;
};

export const createDownloadOutputDirectory = async (selected: string, paths: string[]) => {
  const path = resolve(selected);
  try {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 }).catch((error: unknown) => {
      throw errorCode(error) === 'EEXIST'
        ? new Error(`${dirname(path)} is not a directory.`)
        : error;
    });
    const output = await createOrAcceptEmpty(
      join(await realpath(dirname(path)), basename(path)),
      paths,
    );
    // The receipt is the claim: of two downloads into one empty folder, only one can create it.
    await writeFile(join(output, downloadReceipt), '', { flag: 'wx', mode: 0o600 });
    return output;
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    // Nothing is downloaded yet, so this is not an incomplete download.
    throw new CliError({
      code: 'DOWNLOAD_PATH_INVALID',
      message: `Cannot create the download directory: ${destinationFailure(error, path)}`,
      hint: 'Pass --output a new or empty folder that you can write to. Nothing was downloaded.',
    });
  }
};

const createArtifactDirectories = async (root: string, path: string) => {
  let directory = root;
  const parents = new Set([root]);
  for (const part of path.split('/').slice(0, -1)) {
    directory = join(directory, part);
    await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'EEXIST') {
        throw error;
      }
    });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || (await realpath(directory)) !== directory) {
      throw apiClientError('DOWNLOAD_PATH_INVALID', 'Artifact directories cannot contain links.');
    }
    parents.add(directory);
  }
  return { directory, parents };
};

/** Downloads in flight at once: each is one API request, mostly spent waiting on the server. */
const concurrentDownloads = 4;

/** Run `work` over the items, a few at a time. After a failure nothing new starts, and it throws once the rest end. */
export const downloadEach = async <T extends object>(
  items: Iterable<T>,
  work: (item: T) => Promise<void>,
) => {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      await work(item).catch((error: unknown) => {
        queue.length = 0;
        throw error;
      });
    }
  };
  const settled = await Promise.allSettled(Array.from({ length: concurrentDownloads }, worker));
  const failed = settled.find((result) => result.status === 'rejected');
  if (failed) {
    throw failed.reason;
  }
};

export type ArtifactWrite = {
  route: string;
  root: string;
  descriptor: ArtifactDescriptor;
  signal: AbortSignal;
};

export const writeArtifact = async (account: ArtifactAccount, write: ArtifactWrite) => {
  const { route, root, descriptor, signal } = write;
  const { directory, parents } = await createArtifactDirectories(root, descriptor.path);
  const path = join(directory, basename(descriptor.path));
  const file = await open(
    path,
    constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
    0o600,
  );
  try {
    await artifactBytes(account, {
      path: route,
      expected: descriptor,
      consume: async (chunk) => {
        await file.writeFile(chunk);
      },
      signal,
    });
    const stored = await file.stat(),
      target = await lstat(path);
    if (
      stored.nlink !== 1 ||
      !target.isFile() ||
      target.isSymbolicLink() ||
      stored.ino !== target.ino ||
      stored.dev !== target.dev ||
      (await realpath(path)) !== path
    ) {
      throw apiClientError(
        'DOWNLOAD_PATH_INVALID',
        'Artifact destination changed during transfer.',
      );
    }
    await file.sync();
    for (const parent of parents) {
      const folder = await open(
        parent,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        await folder.sync();
      } finally {
        await folder.close();
      }
    }
  } finally {
    // Preserve partial bytes: this pathname may now belong to a replacement file.
    await file.close();
  }
};

export const resultError = (error: Error, download: boolean) =>
  error instanceof CliError
    ? error
    : new CliError({
        code: download ? 'DOWNLOAD_INCOMPLETE' : 'RESULTS_UNAVAILABLE',
        message: download
          ? 'Evidence download did not complete; retained partial files are not a verified bundle.'
          : 'Could not read verified result evidence securely.',
        hint: download
          ? 'Preserve partial files and retry with a new or empty output directory. No cloud execution was changed.'
          : 'Check the selected account and IDs, then repeat the read. No execution is retried.',
      });
