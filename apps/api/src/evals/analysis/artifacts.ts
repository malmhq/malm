import type { z } from 'zod';
import {
  ApiError,
  InvariantError,
  canonicalJson,
  objectChunkSchema,
  parseJson,
  toJsonValue,
} from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import { analysisCheckpointSchema, analysisSourceIdentity } from '@malm/eval-contracts';
import type { analysisRowSchema } from './analysis.schema.ts';
import { capturePrefix } from '../execution-workers/evidence/allocation.ts';

export const analysisPrefix = (
  row: { org_id: string; evaluation_id: string; execution_id: string },
  id: string,
) =>
  `${capturePrefix({ org_id: row.org_id, evaluation_id: row.evaluation_id, id: row.execution_id })}/analyses/${id}`;

type Row = z.infer<typeof analysisRowSchema>;
type Manifest = z.infer<typeof analysisCheckpointSchema>;

const releasedOutput = (row: Row, prefix: string) => {
  const { output } = row;
  if (
    !output ||
    !row.released_at ||
    !['completed', 'error', 'cancelled'].includes(row.status) ||
    output.bytes > 1024 ** 2 ||
    output.key !== `${prefix}/manifests/${output.sha256}`
  ) {
    throw new ApiError({
      status: 409,
      code: 'ANALYSIS_OUTPUT_UNAVAILABLE',
      message: 'Analysis output is not completely acknowledged and released. Preserve its request.',
    });
  }
  return output;
};

const readManifestText = async (
  stream: AsyncIterable<unknown> & { destroy: () => unknown },
  limit: number,
) => {
  const chunks: Buffer[] = [];
  let bytes = 0;
  try {
    for await (const part of stream) {
      const chunk = Buffer.from(objectChunkSchema.parse(part));
      bytes += chunk.length;
      if (bytes > limit) {
        throw new InvariantError('Analysis metadata exceeds its inventory.');
      }
      chunks.push(chunk);
    }
  } finally {
    stream.destroy();
  }
  return { bytes, text: Buffer.concat(chunks).toString('utf8') };
};

const statusMatches = (manifest: Manifest, row: Row) =>
  manifest.status === row.status || (row.status === 'cancelled' && manifest.status === 'completed');

const sourceMatches = (manifest: Manifest, row: Row) => {
  const identity = analysisSourceIdentity(row.source);
  return (
    manifest.source_request_id === identity.request_id &&
    manifest.source_sha256 === identity.sha256 &&
    manifest.input_sha256 === row.input_sha256 &&
    manifest.settings_sha256 === row.settings_sha256
  );
};

const manifestMatchesRow = (manifest: Manifest, row: Row, id: string) =>
  manifest.analysis_id === id &&
  manifest.org_id === row.org_id &&
  manifest.evaluation_id === row.evaluation_id &&
  manifest.execution_id === row.execution_id &&
  sourceMatches(manifest, row) &&
  statusMatches(manifest, row);

/** Read only the acknowledged manifest for this exact tenant, source and settings. */
export const readAnalysisCheckpoint = async (request: {
  store: ObjectStore;
  bucket: string;
  row: Row;
  signal: AbortSignal;
}) => {
  const { store, bucket, row, signal } = request;
  const id = row.reused_analysis_id ?? row.id;
  const prefix = analysisPrefix(row, id);
  const output = releasedOutput(row, prefix);
  const stream = await store.readVerified({ bucket, ...output }, signal);
  const { bytes, text } = await readManifestText(stream, output.bytes);
  const manifest = analysisCheckpointSchema.parse(parseJson(text));
  if (
    bytes !== output.bytes ||
    canonicalJson(toJsonValue(manifest)).hash !== output.sha256 ||
    !manifestMatchesRow(manifest, row, id)
  ) {
    throw new ApiError({
      status: 409,
      code: 'ANALYSIS_OUTPUT_INVALID',
      message: 'Analysis output differs from its accepted source. Preserve the retained files.',
    });
  }
  return { manifest, prefix };
};
