import { canonicalJson, toJsonValue, parseJson, ObjectStoreError } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import { nativeCheckpointLimits, controllerTrialVerdictSchema } from '@malm/eval-contracts';
import type { controllerTrialCheckpointSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import type { controllerCaptureWork } from './work.ts';
import { verifyNativeFiles } from '../../../execution-workers/evidence/native/files.ts';
import { verifySealedFiles } from './transfers.ts';
import { capturePrefix } from '../../../execution-workers/evidence/allocation.ts';

export const trialCapturePrefix = (manifest: z.infer<typeof controllerTrialCheckpointSchema>) =>
  capturePrefix({
    org_id: manifest.org_id,
    evaluation_id: manifest.evaluation_id,
    id: manifest.execution_id,
  });
/** Where a capture's files wait to be sealed, under its execution's prefix, one per content hash. */
export const trialCaptureStaging = (
  manifest: z.infer<typeof controllerTrialCheckpointSchema>,
  hash: string,
) => `trials/${manifest.trial_id}/${String(manifest.attempt)}/${hash}`;
export const trialCaptureKey = (
  manifest: z.infer<typeof controllerTrialCheckpointSchema>,
  hash: string,
) =>
  `${trialCapturePrefix(manifest)}/trial-checkpoints/${manifest.trial_id}/${String(manifest.attempt)}/${hash}/manifest.json`;

/** All storage I/O runs after the short transfer reservation transaction. */
export const verifyTrialCapture = async ({
  store,
  bucket,
  manifest,
  work,
  hash,
  signal,
}: {
  store: ObjectStore;
  bucket: string;
  manifest: z.infer<typeof controllerTrialCheckpointSchema>;
  work: Awaited<ReturnType<typeof controllerCaptureWork>>;
  hash: string;
  signal: AbortSignal;
}) => {
  const canonical = canonicalJson(toJsonValue(manifest));
  if (canonical.hash !== hash) {
    throw new ObjectStoreError('object_metadata_corrupt');
  }
  // Never trust the upload record: every listed file must be sealed, whole and unchanged.
  await verifySealedFiles({
    store,
    bucket,
    prefix: trialCapturePrefix(manifest),
    files: manifest.files,
    signal,
  });
  const { outcomes } = await verifyNativeFiles({
    store,
    bucket,
    row: {
      id: manifest.execution_id,
      org_id: manifest.org_id,
      evaluation_id: work.evaluation_id,
      config_snapshot: work.config,
      selected_trials: [work.selected],
    },
    manifest,
    signal,
  });
  const reference = await store.putJson(
    { bucket, key: trialCaptureKey(manifest, hash) },
    parseJson(Buffer.from(canonical.bytes).toString('utf8')),
    { maxBytes: nativeCheckpointLimits.metadata, signal },
  );
  if (reference.sha256 !== hash || reference.bytes !== canonical.bytes.byteLength) {
    throw new ObjectStoreError('object_metadata_corrupt');
  }
  return {
    reference: { key: reference.key, bytes: reference.bytes, sha256: reference.sha256 },
    outcome: controllerTrialVerdictSchema.parse({ ...outcomes[0], manifest_sha256: hash }),
  };
};
