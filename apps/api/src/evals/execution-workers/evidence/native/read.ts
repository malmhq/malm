import type { z } from 'zod';
import type { workerCheckpointSchema } from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { workerExecutionRowSchema } from '../../worker.schema.ts';
import { trialCheckpointIncomplete } from '../../../trial-checkpoint-errors.ts';

export type NativeFilesInput = {
  store: ObjectStore;
  bucket: string;
  row: Pick<
    z.infer<typeof workerExecutionRowSchema>,
    'id' | 'org_id' | 'evaluation_id' | 'config_snapshot' | 'selected_trials'
  >;
  manifest: Pick<
    z.infer<typeof workerCheckpointSchema>,
    | 'attempts'
    | 'files'
    | 'config_sha256'
    | 'input_sha256'
    | 'preparation_sha256'
    | 'redaction_checked'
    | 'status'
  >;
  signal: AbortSignal;
};
export type NativeFiles = NativeFilesInput & { prefix: string };

export const readNativeFile = async <T extends z.ZodType>(
  { store, bucket, manifest, signal, prefix }: NativeFiles,
  path: string,
  schema: T,
) => {
  const file = manifest.files.find((item) => item.path === path);
  if (!file) {
    throw trialCheckpointIncomplete(`Required checkpoint file ${path} is missing.`);
  }
  if (file.bytes > 1024 ** 2) {
    throw trialCheckpointIncomplete(
      `Required checkpoint file ${path} is ${String(file.bytes)} bytes; the limit is ${String(1024 ** 2)}.`,
    );
  }
  return store.readJson({ bucket, key: `${prefix}/objects/${file.sha256}` }, schema, {
    maxBytes: 1024 ** 2,
    signal,
  });
};
