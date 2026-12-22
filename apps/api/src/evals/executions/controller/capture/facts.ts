import { posix } from 'node:path';
import type { z } from 'zod';
import { recordedSchema } from '../../../facts/trajectory.schema.ts';
import {
  reviewEvidenceManifestSchema,
  trialRecordSchema,
  type controllerTrialCheckpointSchema,
} from '@malm/eval-contracts';
import type { ObjectStore } from '@malm/object-storage';
import { trialFacts } from '../../../facts/trial-facts.ts';
import { trialCapturePrefix } from './verify.ts';

type Manifest = z.infer<typeof controllerTrialCheckpointSchema>;

/** Reads the facts from the verified capture, so no client ever supplies them. */
export const readTrialFacts = async ({
  store,
  bucket,
  manifest,
  signal,
}: {
  store: ObjectStore;
  bucket: string;
  manifest: Manifest;
  signal: AbortSignal;
}) => {
  const read = async <T extends z.ZodType>(path: string, schema: T) => {
    const file = manifest.files.find((item) => item.path === path);
    return file
      ? store.readJson(
          { bucket, key: `${trialCapturePrefix(manifest)}/objects/${file.sha256}` },
          schema,
          { maxBytes: file.bytes, signal },
        )
      : null;
  };
  /** The task trajectory in the attempt's evidence snapshot, or undefined without one. */
  const taskTrajectory = async () => {
    const path = manifest.files.find((file) => file.path.endsWith('/evidence/manifest.json'))?.path;
    const evidence = path ? await read(path, reviewEvidenceManifestSchema) : null;
    const source = evidence?.sources.find(
      (item) =>
        item.status === 'available' &&
        item.role === 'trajectory' &&
        item.format === 'json' &&
        item.original.path.endsWith('/steps/task/agent/trajectory.json'),
    );
    return path && source?.status === 'available'
      ? read(posix.join(posix.dirname(path), source.path), recordedSchema)
      : undefined;
  };
  const attempt = manifest.attempts[0];
  const record = attempt ? await read(attempt.record, trialRecordSchema) : null;
  return trialFacts(await taskTrajectory(), record ?? {});
};
