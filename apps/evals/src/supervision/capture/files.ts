import { constants } from 'node:fs';
import { open, mkdir, rename, readdir, rm } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { dirname, join, resolve, relative, isAbsolute } from 'node:path';
import { createHash } from 'node:crypto';
import { v4 as randomUUID } from 'uuid';
import { inputPathSchema } from '@malm/eval-contracts';
import { trialCheckpointIncomplete } from './capture.schema.ts';
import { errorCode } from '@malm/os-compat';

export const digest = (body: Uint8Array) => createHash('sha256').update(body).digest('hex');
const directoryFlags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;

// Linux directory descriptors anchor every lookup, including concurrent path replacements.
export const anchored = async (path: string) => {
  if (process.platform !== 'linux' || resolve(path) !== path) {
    throw trialCheckpointIncomplete();
  }
  let handle = await open('/', directoryFlags);
  try {
    for (const part of path.split('/').filter(Boolean)) {
      const next = await open(`/proc/self/fd/${String(handle.fd)}/${part}`, directoryFlags);
      await handle.close();
      handle = next;
    }
    return handle;
  } catch {
    await handle.close();
    throw trialCheckpointIncomplete();
  }
};

const secretNeedles = (secrets: string[]) =>
  secrets
    .filter(Boolean)
    .flatMap((secret) => [
      secret,
      JSON.stringify(secret).slice(1, -1),
      encodeURIComponent(secret),
      secret
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;'),
    ])
    .map((secret) => Buffer.from(secret));

const openParent = async (root: FileHandle, path: string) => {
  inputPathSchema.parse(path);
  const parts = path.split('/');
  const name = parts.pop();
  if (!name) {
    throw trialCheckpointIncomplete();
  }
  let handle = await open(`/proc/self/fd/${String(root.fd)}/.`, directoryFlags);
  try {
    for (const part of parts) {
      const next = await open(`/proc/self/fd/${String(handle.fd)}/${part}`, directoryFlags);
      await handle.close();
      handle = next;
    }
    return { handle, name };
  } catch (error) {
    await handle.close();
    throw error;
  }
};

const readStableFile = async (file: FileHandle) => {
  const before = await file.stat();
  if (!before.isFile()) {
    throw trialCheckpointIncomplete();
  }
  const body = Buffer.alloc(before.size);
  let offset = 0;
  while (offset < body.length) {
    const read = await file.read(body, offset, body.length - offset, offset);
    if (!read.bytesRead) {
      throw trialCheckpointIncomplete();
    }
    offset += read.bytesRead;
  }
  const after = await file.stat();
  if (
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs ||
    before.ctimeMs !== after.ctimeMs
  ) {
    throw trialCheckpointIncomplete();
  }
  return body;
};

const readWithoutSecrets = async (file: FileHandle, needles: Buffer[], diagnostic: boolean) => {
  const body = await readStableFile(file);
  if (needles.some((needle) => body.includes(needle))) {
    if (diagnostic) {
      return null;
    }
    throw trialCheckpointIncomplete();
  }
  return body;
};

export const reader = async (directory: string, secrets: string[]) => {
  const root = await anchored(directory);
  const needles = secretNeedles(secrets);
  return {
    close: () => root.close(),
    read: async (
      path: string,
      optional: boolean | 'diagnostic' = false,
    ): Promise<Buffer | null> => {
      let folder: Awaited<ReturnType<typeof openParent>> | undefined;
      let file: FileHandle | undefined;
      try {
        folder = await openParent(root, path);
        file = await open(
          `/proc/self/fd/${String(folder.handle.fd)}/${folder.name}`,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        );
        return await readWithoutSecrets(file, needles, optional === 'diagnostic');
      } catch (error) {
        if (optional && errorCode(error) === 'ENOENT') {
          return null;
        }
        throw trialCheckpointIncomplete();
      } finally {
        await file?.close();
        await folder?.handle.close();
      }
    },
    list: async (path: string): Promise<string[]> => {
      let folder: Awaited<ReturnType<typeof openParent>> | undefined;
      let handle: FileHandle | undefined;
      try {
        folder = await openParent(root, path);
        handle = await open(
          `/proc/self/fd/${String(folder.handle.fd)}/${folder.name}`,
          directoryFlags,
        );
        return (await readdir(`/proc/self/fd/${String(handle.fd)}`)).sort();
      } catch (error) {
        if (errorCode(error) === 'ENOENT') {
          return [];
        }
        throw trialCheckpointIncomplete();
      } finally {
        await handle?.close();
        await folder?.handle.close();
      }
    },
  };
};

export const publishSpool = async (
  directory: string,
  files: Map<string, Buffer>,
  manifest: Buffer,
) => {
  const parent = await anchored(dirname(directory));
  const metadata = await parent.stat();
  if (metadata.uid !== process.getuid?.() || metadata.mode & 0o077) {
    await parent.close();
    throw trialCheckpointIncomplete();
  }
  const name = relative(dirname(directory), directory);
  if (!name || isAbsolute(name) || name.includes('/')) {
    await parent.close();
    throw trialCheckpointIncomplete();
  }
  const temporary = `.checkpoint-${randomUUID()}`;
  const base = `/proc/self/fd/${String(parent.fd)}`;
  const output = join(base, temporary);
  try {
    await mkdir(output, { mode: 0o700 });
    const contents = new Map<string, Buffer>(
      [...files].map(([path, body]) => [`files/${path}`, body]),
    );
    contents.set('manifest.json', manifest);
    for (const [path, body] of contents) {
      const target = join(output, path);
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      const file = await open(
        target,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
        0o400,
      );
      try {
        await file.writeFile(body);
        await file.sync();
      } finally {
        await file.close();
      }
    }
    const seal = async (path: string): Promise<void> => {
      for (const item of await readdir(path, { withFileTypes: true })) {
        if (item.isDirectory()) {
          await seal(join(path, item.name));
        }
      }
      const folder = await open(path, directoryFlags);
      try {
        await folder.chmod(0o500);
        await folder.sync();
      } finally {
        await folder.close();
      }
    };
    // Directory rename cannot replace a nonempty checkpoint. It also recovers
    // an empty reservation left by releases that reserved the name first.
    // Seal after the rename: a Docker Desktop or OrbStack bind mount refuses to
    // move a directory whose owner write bit is already cleared.
    await rename(output, join(base, name));
    await seal(join(base, name));
    await parent.sync();
  } finally {
    try {
      await rm(output, { recursive: true, force: true });
    } finally {
      await parent.close();
    }
  }
};
