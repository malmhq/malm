import { InvariantError, canonicalJson, parseJson, toJsonValue } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import { analysisArtifactLimits } from '@malm/eval-contracts';
import type { z } from 'zod';
import type { analysisOutputSchema } from './controller.schema.ts';
import {
  chargeOnce,
  movesPerUpload,
  uploadCapturedFiles,
} from '../../executions/controller/capture/transfers.ts';

type AnalysisPublication = {
  store: ObjectStore;
  bucket: string;
  prefix: string;
  output: z.infer<typeof analysisOutputSchema>;
  grant: (bytes: number, operations: number) => Promise<void>;
  signal: AbortSignal;
};

export const publishAnalysisOutput = async ({
  store,
  bucket,
  prefix,
  output,
  grant,
  signal,
}: AnalysisPublication) => {
  const encoded = canonicalJson(toJsonValue(output.manifest));
  if (encoded.bytes.length > analysisArtifactLimits.metadata) {
    throw new InvariantError('Analysis checkpoint metadata exceeds its publication bound.');
  }
  // Identical contents share one object, which is sent and charged once.
  const distinct = [...new Map(output.manifest.files.map((file) => [file.sha256, file])).values()];
  const charged = await chargeOnce(grant, distinct, movesPerUpload);
  await uploadCapturedFiles({
    store,
    bucket,
    transfer: { prefix, staging: output.manifest.analysis_id, grant: charged },
    directory: output.directory,
    files: output.manifest.files,
    signal,
  });
  signal.throwIfAborted();
  const ref = {
    key: `${prefix}/manifests/${encoded.hash}`,
    sha256: encoded.hash,
    bytes: encoded.bytes.length,
  };
  await grant(ref.bytes * 2, 2);
  const saved = await store.putJson(
    { bucket, key: ref.key },
    parseJson(Buffer.from(encoded.bytes).toString('utf8')),
    { maxBytes: analysisArtifactLimits.metadata, signal },
  );
  if (saved.sha256 !== ref.sha256 || saved.bytes !== ref.bytes) {
    throw new InvariantError('Analysis checkpoint bytes changed during publication.');
  }
  return ref;
};
