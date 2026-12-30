import type { z } from 'zod';
import type { resultCaptureManifestSchema } from './manifest.schema.ts';

export const nativeCheckpointLimits = {
  metadata: 256 * 1024,
  execution: 1024 ** 2,
};
export const savedCheckpointLimits = {
  metadata: 1024 ** 2,
  execution: 2 * 1024 ** 2,
};
/** The control files with their own size limit; the others share the metadata limit. */
const controlFileLimits = new Map([
  ['controller/diagnostic.json', 64 * 1024],
  ['controller/task-stop.json', 512 * 1024],
]);
export const controlFileLimit = (path: string) =>
  controlFileLimits.get(path) ?? nativeCheckpointLimits.metadata;

export const checkpointLimits = (manifest: z.infer<typeof resultCaptureManifestSchema>) =>
  'kind' in manifest && ['grade', 'rerun'].includes(manifest.kind)
    ? savedCheckpointLimits
    : nativeCheckpointLimits;

export const checkpointJsonBytes = (
  manifest: z.infer<typeof resultCaptureManifestSchema>,
  path: string,
) => (path === 'execution.json' ? checkpointLimits(manifest).execution : 1024 ** 2);
