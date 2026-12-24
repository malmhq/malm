import { constants } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { dirname, join } from 'node:path';
import type { Stats } from 'node:fs';
import { lstat, mkdir, open, link, unlink } from 'node:fs/promises';
import { InvariantError, objectChunkSchema, parseJson } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import {
  controllerActionClaimSchema,
  inputManifestSchema,
  inputPlanRequestSchema,
} from '@malm/eval-contracts';
import type { inputReferenceSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { saveControllerFact } from '../state.ts';

type Scope = z.infer<typeof controllerActionClaimSchema>;
export const controllerExecutionRoot = (
  scope: Pick<Scope, 'org_id' | 'evaluation_id' | 'execution_id'>,
) =>
  `/var/lib/malm/work/orgs/${scope.org_id}/evaluations/${scope.evaluation_id}/executions/${scope.execution_id}`;

/** The bootstrap root already exists; every newly created ancestor is private and fsynced. */
export const privatePreparationDirectory = async (directory: string) => {
  const root = '/var/lib/malm/work';
  if (!directory.startsWith(root + '/')) {
    throw new InvariantError('Preparation directory escapes its installed root.');
  }
  let current = root;
  for (const part of ['', ...directory.slice(root.length + 1).split('/')]) {
    if (part) {
      const parent = current;
      current = join(current, part);
      await mkdir(current, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') {
          throw error;
        }
      });
      const handle = await open(
        parent,
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
    const info = await lstat(current);
    if (!info.isDirectory() || info.isSymbolicLink() || info.uid !== 0 || info.mode & 0o077) {
      throw new InvariantError('Preparation directory is not privately installed.');
    }
  }
};

type Sealed = { sha256: string; bytes: number };

const assertSealedAndBounded = (info: Stats, expected: Sealed) => {
  if (!info.isFile() || info.uid !== 0 || info.mode & 0o222 || info.size !== expected.bytes) {
    throw new InvariantError('Frozen input is not sealed and bounded.');
  }
};

const assertUnchanged = (
  stats: { before: Stats; after: Stats },
  sha256: string,
  expected: Sealed,
) => {
  const { before, after } = stats;
  if (
    before.ino !== after.ino ||
    before.mtimeMs !== after.mtimeMs ||
    before.ctimeMs !== after.ctimeMs ||
    sha256 !== expected.sha256
  ) {
    throw new InvariantError('Frozen input bytes changed.');
  }
};

/** Hashes in chunks: an input may be a large package, which must not be held in memory. */
const assertStagedInput = async (path: string, expected: Sealed) => {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    assertSealedAndBounded(info, expected);
    const hash = createHash('sha256');
    for await (const chunk of file.createReadStream({ autoClose: false })) {
      hash.update(objectChunkSchema.parse(chunk));
    }
    assertUnchanged({ before: info, after: await file.stat() }, hash.digest('hex'), expected);
  } finally {
    await file.close();
  }
};

type FrozenManifestSource = {
  bucket: string;
  ref: z.infer<typeof inputReferenceSchema>;
  signal: AbortSignal;
};

const readManifestText = async (store: ObjectStore, source: FrozenManifestSource) => {
  const { bucket, ref, signal } = source;
  if (ref.bytes > 262144) {
    throw new InvariantError('Frozen input manifest exceeds its metadata allowance.');
  }
  const body = await store.readVerified({ bucket, ...ref }, signal);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const part of body) {
      const bytes = Buffer.from(objectChunkSchema.parse(part));
      size += bytes.length;
      if (size > 262144) {
        throw new InvariantError('Input manifest is oversized.');
      }
      chunks.push(bytes);
    }
  } finally {
    body.destroy();
  }
  return Buffer.concat(chunks).toString('utf8');
};

const ownsManifest = (
  manifest: z.infer<typeof inputManifestSchema>,
  scope: Pick<Scope, 'org_id' | 'evaluation_id' | 'execution_id'>,
  ref: z.infer<typeof inputReferenceSchema>,
) => {
  const inputs = `orgs/${scope.org_id}/evaluations/${scope.evaluation_id}/inputs/`;
  // A run manifest names files of other uploads, but only of this organization and evaluation.
  const ownsFile = ({ key, sha256 }: (typeof manifest.files)[number]) =>
    key.startsWith(inputs) &&
    new RegExp(`^[0-9a-f-]{36}/files/\\d+-${sha256}$`, 'u').test(key.slice(inputs.length));
  return (
    manifest.org_id === scope.org_id &&
    manifest.evaluation_id === scope.evaluation_id &&
    manifest.revision === ref.revision &&
    ref.key === `${inputs}${manifest.upload_id}/manifest.json` &&
    manifest.files.every(ownsFile)
  );
};

const readFrozenInputs = async (
  store: ObjectStore,
  scope: Pick<Scope, 'org_id' | 'evaluation_id' | 'execution_id'>,
  source: FrozenManifestSource,
) => {
  const json = await readManifestText(store, source);
  const manifest = inputManifestSchema.parse(parseJson(json));
  if (!ownsManifest(manifest, scope, source.ref)) {
    throw new InvariantError('Frozen input ownership differs from the execution.');
  }
  inputPlanRequestSchema.parse({
    expected_revision: manifest.revision,
    files: manifest.files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })),
  });
  return { manifest, json };
};

export const stageControllerInputs = async (
  store: ObjectStore,
  scope: Scope,
  source: FrozenManifestSource,
) => {
  const { bucket, ref, signal } = source;
  controllerActionClaimSchema.parse(scope);
  const { manifest, json } = await readFrozenInputs(store, scope, source);
  const directory = join(controllerExecutionRoot(scope), 'inputs');
  await privatePreparationDirectory(directory);
  for (const file of manifest.files) {
    signal.throwIfAborted();
    const target = join(directory, file.path);
    await privatePreparationDirectory(dirname(target));
    const existing = await lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') {
        throw error;
      }
      return null;
    });
    if (existing) {
      await assertStagedInput(target, file);
      continue;
    }
    const temporary = join(dirname(target), '.' + randomUUID() + '.pending');
    const handle = await open(
      temporary,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      const source = await store.readVerified({ bucket, ...file }, signal);
      try {
        await handle.writeFile(source, { signal });
      } finally {
        source.destroy();
      }
      await handle.chmod(0o400);
      await handle.sync();
      await link(temporary, target);
      const parent = await open(
        dirname(target),
        constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
      );
      try {
        await parent.sync();
      } finally {
        await parent.close();
      }
    } finally {
      await handle.close();
      await unlink(temporary);
    }
  }
  const marker = join(directory, '.manifest.json');
  await saveControllerFact(marker, manifest);
  // The object-store hash authenticates uploaded bytes, whose JSON key order is not canonical.
  await saveControllerFact(join(directory, '.manifest-source.json'), { reference: ref, json });
  return directory;
};
