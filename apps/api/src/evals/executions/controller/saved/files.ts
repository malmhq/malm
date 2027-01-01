import type { z } from 'zod';
import { InvariantError, objectChunkSchema, parseJson } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { Database } from '../../../../database/connection.ts';
import type { checkpointFileSchema, controllerActionClaimSchema } from '@malm/eval-contracts';
import { capturePrefix } from '../../../execution-workers/evidence/allocation.ts';
import { grantControllerSavedTransfer } from '../actions/saved-grade.ts';
import { stageCapturedFiles, uploadCapturedFiles } from '../capture/transfers.ts';

type Scope = z.infer<typeof controllerActionClaimSchema>;
/** The saved action's database, storage and claim; the controller run context satisfies it. */
type SavedStorage = {
  pool: Database;
  store: ObjectStore;
  config: { S3_BUCKET: string };
  scope: Scope;
};
type CheckpointFile = z.infer<typeof checkpointFileSchema>;

const grantFor =
  ({ pool, scope }: SavedStorage, trial: string) =>
  (bytes: number, operations: number) =>
    grantControllerSavedTransfer(pool, { scope, trial }, { bytes, operations });

/** Reuse the native verifier with real hash-checked storage reads and durable transfer charges. */
export const controllerSavedStore = (
  storage: SavedStorage,
  pinned: { files: CheckpointFile[]; trial: string },
) => {
  const { store, scope } = storage;
  const bucket = storage.config.S3_BUCKET;
  const prefix =
    capturePrefix({
      org_id: scope.org_id,
      evaluation_id: scope.evaluation_id,
      id: scope.execution_id,
    }) + '/objects/';
  const inventory = new Map(pinned.files.map((file) => [prefix + file.sha256, file]));
  const grant = grantFor(storage, pinned.trial);
  // The first read charges the whole inventory, so reads do not each wait for a transaction.
  let charged: Promise<void> | undefined;
  const charge = () =>
    (charged ??= grant(
      pinned.files.reduce((bytes, file) => bytes + file.bytes, 0),
      pinned.files.length,
    ));
  const check = (reference: { bucket: string; key: string }) => {
    const file = inventory.get(reference.key);
    if (reference.bucket !== bucket || !file) {
      throw new InvariantError('Saved grading may only read its pinned evidence inventory.');
    }
    return file;
  };
  const protectedStore: ObjectStore = {
    ...store,
    verify: async (reference, signal) => {
      const file = check(reference);
      if (reference.bytes !== file.bytes || reference.sha256 !== file.sha256) {
        throw new InvariantError('Saved verification changed its source inventory.');
      }
      await charge();
      return store.verify(reference, signal);
    },
    readVerified: async (reference, signal) => {
      const file = check(reference);
      if (reference.bytes !== file.bytes || reference.sha256 !== file.sha256) {
        throw new InvariantError('Saved read changed its source inventory.');
      }
      await charge();
      return store.readVerified(reference, signal);
    },
    readJson: async <S extends z.ZodType>(
      reference: Parameters<ObjectStore['readJson']>[0],
      schema: S,
      options: Parameters<ObjectStore['readJson']>[2] = {},
    ): Promise<z.infer<S>> => {
      const { maxBytes = 262144, signal } = options;
      const file = check(reference);
      if (file.bytes > maxBytes) {
        throw new InvariantError('Saved metadata exceeds its pinned read bound.');
      }
      await charge();
      const source = await store.readVerified({ bucket, key: reference.key, ...file }, signal);
      const chunks: Buffer[] = [];
      let size = 0;
      try {
        for await (const part of source) {
          const bytes = Buffer.from(objectChunkSchema.parse(part));
          size += bytes.length;
          if (size > file.bytes) {
            throw new InvariantError('Saved metadata bytes changed.');
          }
          chunks.push(bytes);
        }
        if (size !== file.bytes) {
          throw new InvariantError('Saved metadata was truncated.');
        }
        return schema.parse(parseJson(Buffer.concat(chunks).toString('utf8')));
      } finally {
        source.destroy();
      }
    },
  };
  return protectedStore;
};

const transfer = (
  storage: SavedStorage,
  target: { staging: string | undefined; trial: string },
) => ({
  prefix: capturePrefix({
    org_id: storage.scope.org_id,
    evaluation_id: storage.scope.evaluation_id,
    id: storage.scope.execution_id,
  }),
  staging: 'saved/' + storage.scope.request_id + (target.staging ? '/' + target.staging : ''),
  grant: grantFor(storage, target.trial),
});
export const stageControllerSavedFiles = (
  storage: SavedStorage,
  target: { directory: string; files: CheckpointFile[]; trial: string },
  signal: AbortSignal,
) =>
  stageCapturedFiles({
    store: storage.store,
    bucket: storage.config.S3_BUCKET,
    transfer: transfer(storage, { staging: undefined, trial: target.trial }),
    directory: target.directory,
    files: target.files,
    signal,
  });
export const uploadControllerSavedFiles = (
  storage: SavedStorage,
  target: {
    directory: string;
    files: CheckpointFile[];
    staging: string | undefined;
    trial: string;
  },
  signal: AbortSignal,
) =>
  uploadCapturedFiles({
    store: storage.store,
    bucket: storage.config.S3_BUCKET,
    transfer: transfer(storage, target),
    directory: target.directory,
    files: target.files,
    signal,
  });
