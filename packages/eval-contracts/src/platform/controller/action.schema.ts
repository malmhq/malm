import { z } from 'zod';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import { sha256Schema, checkpointReferenceSchema } from '../inputs.schema.ts';
import { executionResourcesSchema } from '../execution.schema.ts';
import { preparationTimeoutSeconds } from '../preparation/owner.schema.ts';
import { controllerFailureCauseSchema } from './failure.schema.ts';

export const controllerPreparationResources = Object.freeze({
  concurrency: 1,
  cpu_millis: 1000,
  // npm install of a plugin peaks near 0.6 GiB beside rootless BuildKit; 1792 MiB was OOM-killed.
  memory_mib: 3072,
  // Not an allowance: preparation gets no disk limit and admission reserves none of it.
  // This only stops a package that expands without end.
  disk_mib: 65536,
  pids: 256,
  timeout_seconds: preparationTimeoutSeconds,
});

export const controllerActionClaimSchema = z
  .object({
    org_id: z.uuid(),
    evaluation_id: z.uuid(),
    execution_id: z.uuid(),
    request_id: z.uuid(),
    controller_id: z.uuid(),
    action_revision: z.number().int().positive().max(2147483647),
  })
  .strict();

export const controllerReportCursorSchema = z
  .object({
    before_ordinal: z.number().int().nonnegative(),
    head: checkpointReferenceSchema.nullable(),
    final_checkpoint: checkpointReferenceSchema.nullable(),
    entries: z.number().int().nonnegative(),
    bytes: z.number().int().nonnegative(),
    operations: z.number().int().nonnegative(),
    inflight: z
      .object({
        kind: z.enum(['page', 'manifest']),
        checkpoint: checkpointReferenceSchema,
        next_ordinal: z.number().int().nonnegative(),
        entries: z.number().int().nonnegative().max(100),
      })
      .strict()
      .nullable(),
  })
  .strict();

export const controllerExecutionActionSchema = z
  .object({
    protocol: z.literal('controller_execution_action_v1'),
    scope: controllerActionClaimSchema,
    phase: z.enum(['preparation', 'trials', 'saved', 'report']),
    state: z.enum(['claimed', 'requested', 'finished', 'unknown']),
    artifact_sha256: sha256Schema,
    request_sha256: sha256Schema.optional(),
    failure: z
      .enum([
        'preparation_failed',
        'preparation_cancelled',
        'saved_failed',
        'saved_cancelled',
        'report_evidence_unavailable',
        'release_replaced',
      ])
      .optional(),
    /** Why the work failed, in words the user can act on; set with `preparation_failed`, `release_replaced`, a closed `saved_failed` or a report that kept failing. */
    failure_cause: controllerFailureCauseSchema.optional(),
    saved: z.object({ active: z.boolean() }).strict().optional(),
    automatic_trial_id: z.string().min(1).max(120).optional(),
    report: controllerReportCursorSchema.optional(),
    resources: executionResourcesSchema,
  })
  .strict();

/**
 * A saved action's identity is its immutable scope; an automatic review also binds its
 * trial so sibling reviews of one execution get distinct units and state directories.
 */
export const controllerSavedIdentity = (
  action: Pick<z.infer<typeof controllerExecutionActionSchema>, 'scope' | 'automatic_trial_id'>,
) => {
  const hash = canonicalJson(
    toJsonValue(
      action.automatic_trial_id
        ? { scope: action.scope, automatic_trial_id: action.automatic_trial_id }
        : action.scope,
    ),
  ).hash.slice(0, 32);
  return { id: hash, unit: 'malm-saved-grade-' + hash };
};
