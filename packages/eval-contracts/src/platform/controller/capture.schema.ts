import { z } from 'zod';
import { controllerTrialCheckpointSchema } from '../checkpoint.schema.ts';
import { trialSelectionSchema } from '../execution.schema.ts';
import { sha256Schema, checkpointReferenceSchema } from '../inputs.schema.ts';
import { controllerScopeSchema } from './ownership.schema.ts';
import { controllerRuntimeGroupSchema } from './runtime.schema.ts';

const directory = z.string().startsWith('/').max(4096);
export const controllerCaptureCollectionSchema = z
  .object({
    directory,
    controller_directory: directory,
    runtime_group: controllerRuntimeGroupSchema.optional(),
    spool_directory: directory,
    identity: z
      .object(controllerTrialCheckpointSchema.shape)
      .omit({
        attempts: true,
        files: true,
        redaction_checked: true,
        ephemeral_redaction_sha256: true,
      })
      .strict(),
    selected_trials: z.array(trialSelectionSchema).length(1),
    secrets: z.array(z.string().max(16384)).max(100),
    ephemeral_secrets: z.array(z.string().max(16384)).max(100).optional(),
  })
  .strict();

export const controllerCaptureInvocationSchema = z
  .object({
    protocol: z.literal('controller_capture_v1'),
    collection: controllerCaptureCollectionSchema,
  })
  .strict();
export const controllerCaptureResultSchema = z
  .object({
    protocol: z.literal('controller_capture_v1'),
    directory,
    sha256: sha256Schema,
    manifest: controllerTrialCheckpointSchema,
  })
  .strict();

export const controllerResultHeadSchema = controllerScopeSchema
  .extend({
    protocol: z.literal('controller_results_v1'),
    action_revision: z.number().int().positive(),
    sequence: z.number().int().positive(),
    status: z.enum(['completed', 'failed', 'cancelled', 'unknown']),
    manifest_sha256: sha256Schema,
    checkpoint: checkpointReferenceSchema,
  })
  .strict();
