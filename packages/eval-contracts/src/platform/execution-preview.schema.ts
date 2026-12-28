import { z } from 'zod';
import { taskEnforcementSchema } from './task-admission/resources/profile.schema.ts';
import { trialSelectionManifestSchema } from './selection/manifest.schema.ts';
import { executionResourcesSchema, trialSelectionSchema } from './execution.schema.ts';

/** One thing that stops the run, with the command that fixes it and who runs it. */
export const executionBlockerSchema = z.strictObject({
  code: z.string(),
  message: z.string(),
  hint: z.string(),
  fix: z.strictObject({ command: z.string(), actor: z.enum(['agent', 'user']) }),
});
export type ExecutionBlocker = z.infer<typeof executionBlockerSchema>;

export const executionPreviewSchema = z
  .object({
    revision: z.number().int().positive(),
    trials: z.array(trialSelectionSchema).min(1),
    inputs_ready: z.boolean(),
    requested_concurrency: z.number().int().positive(),
    trial_count: z.number().int().positive().optional(),
    selection_manifest: trialSelectionManifestSchema.optional(),
    effective_concurrency: z.number().int().positive().optional(),
    trial_allowance: z.number().int().positive().optional(),
    resources: executionResourcesSchema,
    task_enforcement: taskEnforcementSchema.nullable(),
    preparation_timeout_seconds: z.number().int().nonnegative(),
    blockers: z.array(executionBlockerSchema),
    /** Agents whose model name no public list covers, as `host/model`. */
    models_not_checked: z.array(z.string()),
    credentials: z.array(
      z
        .object({
          reference: z.string(),
          source: z.enum(['organization_binding', 'customer_secret']),
          secret: z
            .strictObject({
              name: z.string(),
              revision: z.number().int().positive().nullable(),
              check_status: z.string(),
            })
            .optional(),
          configured: z.boolean().nullable(),
          enabled: z.boolean().nullable(),
          delivery: z.literal('not_checked'),
          purpose: z.string().nullable(),
          configured_destination: z.string().nullable(),
          destination_authorization: z.literal('not_checked'),
          live_access: z.literal('not_checked'),
        })
        .strict(),
    ),
    model_access: z.literal('not_checked'),
    provider_balance: z.literal('not_checked'),
    capacity_reserved: z.literal(false),
  })
  .strict();
