import { z } from 'zod';
import { controllerFailureCauseSchema, controllerScopeSchema } from '@malm/eval-contracts';

/** A thrown error's stable code, when it owns one that can be persisted. */
export const controllerErrorCodeSchema = z.object({
  code: z.string().regex(/^[A-Z][A-Z0-9_]{2,63}$/u),
});

/** Any thrown object, kept by reference so the recorder can remember it. */
export const controllerErrorObjectSchema = z.instanceof(Object);

/** A thrown value that carries an explanation, without treating it as an Error. */
export const controllerErrorMessageSchema = z.string().min(1);

/** The line a saved grading child writes to stderr when it fails. */
export const savedChildFailureSchema = z.object({
  error: z.literal('CONTROLLER_SAVED_GRADE_FAILED'),
  code: z.string().optional(),
  message: z.string(),
});

/** Review refusals that depend only on the sealed task inputs, so no retry can pass them. */
export const reviewRefusalCodes = [
  'EVAL_ASSIGNED_NEEDS_SEALED_SNAPSHOT',
  'EVAL_ASSIGNED_FROZEN_CHECKS_CHANGED',
  'EVAL_ASSIGNED_SNAPSHOT_OTHER_INPUTS',
  'EVAL_ASSIGNED_NEEDS_SNAPSHOT_NAMESPACE',
  'EVAL_ASSIGNED_NEEDS_EXACT_TRIALS',
  'EVAL_ASSIGNED_NEEDS_NATIVE_EXECUTION',
  'EVAL_NO_UNRESOLVED_REVIEWS',
  'EVAL_SAVED_EXPECTATION_HOLDS_CREDENTIALS',
] as const;

/** One private fact per attempt: what ended its launch before any task could start. */
export const controllerLaunchFailureSchema = z
  .object({
    protocol: z.literal('controller_launch_failure_v1'),
    scope: controllerScopeSchema,
    cause: controllerFailureCauseSchema,
    observed_at: z.iso.datetime(),
  })
  .strict();
