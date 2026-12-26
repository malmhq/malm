import { sealedConfigHash } from './sealed-config.ts';
import { sql } from 'drizzle-orm';
import type { Transaction } from '../../database/connection.ts';
import {
  ApiError,
  canonicalJson,
  objectChunkSchema,
  parseJson,
  toJsonValue,
} from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { checkpointReferenceSchema } from '@malm/eval-contracts';
import {
  controllerSavedTrialCheckpointSchema,
  controllerActionClaimSchema,
  savedCheckpointLimits,
} from '@malm/eval-contracts';
import type { z } from 'zod';
import { controllerSavedResultRowSchema } from './controller-saved.schema.ts';
import { capturePrefix } from '../execution-workers/evidence/allocation.ts';

export const controllerSavedKey = (
  scope: z.infer<typeof controllerActionClaimSchema>,
  trial: { trial_id: string; attempt: number },
  hash: string,
) =>
  `${capturePrefix({ org_id: scope.org_id, evaluation_id: scope.evaluation_id, id: scope.execution_id })}/controller-saved/${scope.request_id}/${trial.trial_id}/${String(trial.attempt)}/${hash}/manifest.json`;

type SavedResultScope = {
  org: string;
  evaluation: string;
  execution: string;
  trial: string;
  attempt: number;
  gradeId: string;
};
type SavedResultRow = z.infer<typeof controllerSavedResultRowSchema>;

const savedScopeDiffers = (head: SavedResultRow['outcome'], scope: SavedResultScope) =>
  head.org_id !== scope.org ||
  head.evaluation_id !== scope.evaluation ||
  head.execution_id !== scope.execution ||
  head.grade_id !== scope.gradeId ||
  head.trial_id !== scope.trial ||
  head.attempt !== scope.attempt;

const savedRevisionDiffers = (row: SavedResultRow, scope: SavedResultScope) => {
  const { trial, attempt } = scope;
  const head = row.outcome;
  return (
    savedScopeDiffers(head, scope) ||
    head.source_sha256 !== row.native_checkpoint.sha256 ||
    canonicalJson(toJsonValue(head.checkpoint)).hash !==
      canonicalJson(toJsonValue(row.checkpoint)).hash ||
    row.checkpoint.key !==
      controllerSavedKey(head, { trial_id: trial, attempt }, row.checkpoint.sha256)
  );
};

/** Historical saved revisions keep their own immutable SQL acknowledgement. */
export const readControllerSavedResultRow = async (
  client: Transaction,
  scope: SavedResultScope,
) => {
  const { org, evaluation, execution, trial, attempt, gradeId } = scope;
  const result =
    await client.execute(sql`SELECT e.config AS config,e.sealed_config_sha256,s.preparation AS candidate,e.inputs AS input_manifest,g.native_checkpoint,g.checkpoint,g.outcome,g.grade_id AS grade_id
    FROM malm.trial_actions g JOIN malm.executions e ON e.org_id=g.org_id AND e.id=g.execution_id
    JOIN malm.execution_states s ON s.org_id=g.org_id AND s.execution_id=g.execution_id
    JOIN malm.attempts t ON t.org_id=g.org_id AND t.execution_id=g.execution_id AND t.trial_id=g.trial_id AND t.attempt=g.attempt
    WHERE g.org_id=${org} AND e.evaluation_id=${evaluation} AND g.execution_id=${execution} AND g.trial_id=${trial} AND g.attempt=${attempt} AND g.grade_id=${gradeId}
      AND g.kind IN ('grade','review') AND g.state='verified' AND g.native_checkpoint=t.checkpoint`);
  if (!result.rows.length) {
    throw new ApiError({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Saved grading revision not found.',
    });
  }
  const row = controllerSavedResultRowSchema.parse(result.rows[0]);
  if (savedRevisionDiffers(row, scope)) {
    throw new ApiError({
      status: 409,
      code: 'GRADE_SCOPE_INVALID',
      message: 'Retain the original acknowledged grading revision.',
    });
  }
  return {
    ...row,
    prefix: capturePrefix({ org_id: org, evaluation_id: evaluation, id: execution }),
  };
};

export const readControllerSavedMetadata = async <S extends z.ZodType<object>>(request: {
  store: ObjectStore;
  bucket: string;
  ref: z.infer<typeof checkpointReferenceSchema>;
  schema: S;
  signal: AbortSignal;
}): Promise<z.infer<S>> => {
  const { store, bucket, ref, schema, signal } = request;
  if (ref.bytes > savedCheckpointLimits.metadata) {
    throw new ApiError({
      status: 409,
      code: 'GRADE_TOO_LARGE',
      message: 'Saved metadata exceeds its bound.',
    });
  }
  const source = await store.readVerified({ bucket, ...ref }, signal);
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const part of source) {
      const bytes = Buffer.from(objectChunkSchema.parse(part));
      size += bytes.length;
      if (size > ref.bytes) {
        throw new ApiError({
          status: 409,
          code: 'GRADE_SCOPE_INVALID',
          message: 'Saved metadata changed.',
        });
      }
      chunks.push(bytes);
    }
    const value = schema.parse(parseJson(Buffer.concat(chunks).toString('utf8')));
    if (size !== ref.bytes || canonicalJson(toJsonValue(value)).hash !== ref.sha256) {
      throw new ApiError({
        status: 409,
        code: 'GRADE_SCOPE_INVALID',
        message: 'Saved metadata changed.',
      });
    }
    return value;
  } finally {
    source.destroy();
  }
};

type SavedManifest = z.infer<typeof controllerSavedTrialCheckpointSchema>;

type Hashable = Parameters<typeof toJsonValue>[0];
const sameHash = (left: Hashable, right: Hashable) =>
  canonicalJson(toJsonValue(left)).hash === canonicalJson(toJsonValue(right)).hash;

const manifestSourceDiffers = (manifest: SavedManifest, row: SavedResultRow) => {
  const head = row.outcome;
  const original = manifest.source;
  return (
    manifest.source_checkpoint.sha256 !== head.source_sha256 ||
    original.trial_id !== head.trial_id ||
    original.attempt !== head.attempt ||
    original.config_sha256 !== sealedConfigHash(row) ||
    original.input_sha256 !== row.input_manifest.sha256 ||
    original.preparation_sha256 !== canonicalJson(toJsonValue(row.candidate)).hash
  );
};

const manifestGradeDiffers = (manifest: SavedManifest, row: SavedResultRow) => {
  const head = row.outcome;
  const grade = `grades/${head.trial_id}/${row.grade_id}.json`;
  return (
    manifest.attempt.grade !== grade ||
    manifest.files.find((f) => f.path === grade)?.sha256 !== head.grade_sha256 ||
    !sameHash(manifest.attempt.judge_state ?? null, head.judge_state ?? null)
  );
};

export const readControllerSavedCheckpoint = async (request: {
  store: ObjectStore;
  bucket: string;
  row: SavedResultRow & { prefix: string };
  signal: AbortSignal;
}) => {
  const { store, bucket, row, signal } = request;
  const manifest = await readControllerSavedMetadata({
    store,
    bucket,
    ref: row.checkpoint,
    schema: controllerSavedTrialCheckpointSchema,
    signal,
  });
  const head = row.outcome;
  if (
    !sameHash(
      controllerActionClaimSchema.strip().parse(manifest),
      controllerActionClaimSchema.strip().parse(head),
    ) ||
    manifestSourceDiffers(manifest, row) ||
    manifestGradeDiffers(manifest, row)
  ) {
    throw new ApiError({
      status: 409,
      code: 'GRADE_SCOPE_INVALID',
      message: 'Saved grading differs from its original frozen evidence.',
    });
  }
  return manifest;
};
