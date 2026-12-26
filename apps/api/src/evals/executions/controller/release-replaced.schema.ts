import { z } from 'zod';
import {
  controllerActionClaimSchema,
  controllerExecutionActionSchema,
  controllerFailureCauseSchema,
  controllerScopeSchema,
  executionResourcesSchema,
  sandboxIntentSchema,
  sandboxSchema,
} from '@malm/eval-contracts';

/** What the user sees for an execution the new controller ended after an upgrade. */
export const controllerReleaseReplacedCause = controllerFailureCauseSchema.parse({
  code: 'CONTROLLER_RELEASE_REPLACED',
  message:
    'The server was upgraded while this execution ran, so the new controller stopped its work and ended it.',
  next: 'Run the evaluation again.',
});

/** An attempt the controller still holds, with what it recorded about its sandbox. */
export const heldAttemptRowSchema = controllerScopeSchema.extend({
  sandbox: sandboxSchema.nullable(),
  launch_intent: sandboxIntentSchema.nullable(),
});

/** An unreleased attempt and the capture reservation it returns when it is released. */
export const releasedAttemptRowSchema = z.object({
  trial_id: z.string(),
  attempt: z.number().int(),
  bytes: z.coerce.number().int(),
  operations: z.coerce.number().int(),
});

/** The current request's action, if this controller owns one. */
export const currentActionRowSchema = z.object({
  action: controllerExecutionActionSchema.nullable(),
  old_shape: z.boolean(),
});

/** What the action of a run no controller had claimed is made from. */
export const unclaimedExecutionRowSchema = controllerActionClaimSchema
  .omit({ controller_id: true })
  .extend({ resources: executionResourcesSchema, cancelled: z.boolean() });
