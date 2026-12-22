import { z } from 'zod';

export const controllerCapacitySchema = z.object({
  execution_capacity: z.coerce.number().int().positive(),
  execution_held: z.coerce.number().int().nonnegative(),
});
import {
  controllerScopeSchema,
  executionStatusSchema,
  sandboxIntentSchema,
  sandboxSchema,
  trialRetentionStateSchema,
  checkpointReferenceSchema,
} from '@malm/eval-contracts';
import { trialCaptureStateSchema } from './capture/trial-capture.schema.ts';

export const controllerGateRowSchema = z.object({ live: z.boolean() });
export const controllerInterruptionSchema = z
  .object({
    protocol: z.literal('controller_interrupted_runtime_v1'),
    scope: controllerScopeSchema,
  })
  .strict();
export const controllerAttemptRowSchema = z.object({
  controller_id: controllerScopeSchema.shape.controller_id.nullable(),
  status: executionStatusSchema,
  released_at: z.coerce.date().nullable(),
  launch_intent: sandboxIntentSchema.nullable(),
  task_may_have_started: z.boolean(),
  sandbox: sandboxSchema.nullable(),
  retention_state: trialRetentionStateSchema,
  capture: trialCaptureStateSchema.nullable(),
  checkpoint: checkpointReferenceSchema.nullable(),
  safe_failure: z.json().nullable(),
});

export const trialClaimSchema = z.object({
  execution_id: z.string(),
  request_id: z.string(),
  trial_id: z.string(),
  attempt: z.number().int(),
});
