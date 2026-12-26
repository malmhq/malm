import { z } from 'zod';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import {
  analysisReadySourceSchema,
  analysisSourceIdentity,
  analysisStatusSchema,
  controllerExecutionCheckpointSchema,
  checkpointReferenceSchema,
  evalAgentSchema,
  hostedEvalConfigSchema,
  sha256Schema,
  trialSelectionSchema,
} from '@malm/eval-contracts';

/** A finalized parent report. */
export const analysisSourceCheckpointSchema = z
  .object({
    checkpoint: checkpointReferenceSchema,
    manifest: controllerExecutionCheckpointSchema,
    config: hostedEvalConfigSchema,
    /** Set by a migration that rewrote `config`: the hash the sealed manifest still names. */
    sealed_config_sha256: sha256Schema.optional(),
  })
  .strict()
  .refine(
    (source) =>
      canonicalJson(toJsonValue(source.manifest)).hash === source.checkpoint.sha256 &&
      (source.sealed_config_sha256 ?? canonicalJson(toJsonValue(source.config)).hash) ===
        source.manifest.config_sha256 &&
      source.manifest.redaction_checked &&
      source.manifest.result_entries > 0,
    'Analysis needs an exact acknowledged sanitized source and its immutable configuration.',
  );
/** A stored ready-trial source: the frozen selection plus its exact per-trial entries and config. */
export const analysisReadySourceCheckpointSchema = analysisReadySourceSchema
  .extend({ config: hostedEvalConfigSchema })
  .refine(
    (source) => source.config.evaluation_id === source.scope.evaluation_id,
    'A ready source configuration must belong to its evaluation.',
  );
export const analysisStoredSourceSchema = z.union([
  analysisSourceCheckpointSchema,
  analysisReadySourceCheckpointSchema,
]);
export type AnalysisFinalizedSource = z.infer<typeof analysisSourceCheckpointSchema>;
export type AnalysisStoredSource = z.infer<typeof analysisStoredSourceSchema>;
/**
 * The frozen analyst anchor. Not strict: rows frozen before FOUND-197 stored the whole
 * trial record (with `execution_id` and `status`), so reading strips those keys.
 */
export const analysisAnchorSchema = z.object(trialSelectionSchema.shape);
/**
 * One stored analysis row. The database no longer stores `evaluation_id`; it is derived
 * from the source scope, which admission already ties to the execution.
 */
const analysisRowColumnsSchema = z.object({
  id: z.uuid(),
  org_id: z.uuid(),
  execution_id: z.uuid(),
  request_id: z.uuid(),
  request_sha256: sha256Schema,
  source: analysisStoredSourceSchema,
  reviewer_index: z.number().int().min(0).max(7),
  reviewer_agent: evalAgentSchema,
  anchor: analysisAnchorSchema.nullable(),
  output: checkpointReferenceSchema.nullable(),
  reused_analysis_id: z.uuid().nullable(),
  replaces_existing: z.boolean(),
  bytes: z.coerce.number().int().nonnegative(),
  operations: z.coerce.number().int().nonnegative(),
  reserved_bytes: z.coerce.number().int().nonnegative(),
  reserved_operations: z.coerce.number().int().nonnegative(),
  status: analysisStatusSchema.shape.status,
  controller_id: z.uuid().nullable(),
  artifact_sha256: sha256Schema.nullable(),
  input_sha256: sha256Schema.nullable(),
  settings_sha256: sha256Schema.nullable(),
  message: z.string().nullable(),
  claimed_at: z.coerce.date().nullable(),
  launch_granted_at: z.coerce.date().nullable(),
  output_committed_at: z.coerce.date().nullable(),
  released_at: z.coerce.date().nullable(),
  finished_at: z.coerce.date().nullable(),
  cancel_requested_at: z.coerce.date().nullable(),
  created_at: z.coerce.date(),
  updated_at: z.coerce.date(),
});
const analysisScopeMessage = 'Analysis source scope differs from its durable allocation.';
const withDerivedEvaluation = <T extends { source: AnalysisStoredSource }>(row: T) => ({
  ...row,
  evaluation_id: analysisSourceIdentity(row.source).evaluation_id,
});
const sameAnalysisScope = (row: {
  org_id: string;
  execution_id: string;
  source: AnalysisStoredSource;
}) => {
  const identity = analysisSourceIdentity(row.source);
  return (
    row.org_id === identity.org_id &&
    row.execution_id === identity.execution_id &&
    row.source.config.evaluation_id === identity.evaluation_id
  );
};
export const analysisRowSchema = analysisRowColumnsSchema
  .transform(withDerivedEvaluation)
  .refine(sameAnalysisScope, analysisScopeMessage);
/**
 * The columns a status read and a cancel need. Controller-only columns (anchor, reviewer)
 * stay unparsed, so a row an older release wrote can still be read and cancelled.
 */
export const analysisStatusRowSchema = analysisRowColumnsSchema
  .pick({
    id: true,
    org_id: true,
    execution_id: true,
    source: true,
    reviewer_index: true,
    reviewer_agent: true,
    settings_sha256: true,
    status: true,
    created_at: true,
    updated_at: true,
    finished_at: true,
    cancel_requested_at: true,
    released_at: true,
    message: true,
    reused_analysis_id: true,
    output: true,
  })
  .transform(withDerivedEvaluation)
  .refine(sameAnalysisScope, analysisScopeMessage);
export const analysisResourceParamsSchema = z
  .object({ orgId: z.uuid(), analysisId: z.uuid() })
  .strict();
export const analysisArtifactParamsSchema = analysisResourceParamsSchema.extend({
  index: z.coerce.number().int().min(0).max(1023),
});
export const analysisSourceQueryRowSchema = z.object({
  config_snapshot: hostedEvalConfigSchema,
  work_request: z.object({ request_id: z.uuid() }).loose(),
  result_head: z.object({ manifest_sha256: sha256Schema }).loose().nullable(),
});

/** Until an analysis ends its message column holds the current step, which is not a message. */
export const analysisEndMessage = (row: { status: string; message: string | null }) =>
  row.status === 'preparing' || row.status === 'running' ? null : row.message;
