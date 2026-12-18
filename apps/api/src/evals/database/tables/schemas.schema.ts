import { z } from 'zod';
import { secretOriginSchema } from '@malm/contracts';
import type { executionStatusSchema } from '@malm/eval-contracts';
import {
  executionVisibilitySchema,
  sandboxProofSchema,
  controllerNoStartProofSchema,
  controllerTrialExecutionFailureSchema,
  trialSelectionManifestSchema,
  trialSelectionSchema,
} from '@malm/eval-contracts';
import { controllerInterruptionSchema } from '../../executions/controller/ownership.schema.ts';

export type ExecutionStatus = z.infer<typeof executionStatusSchema>;

export const organizationStatusSchema = z.enum(['active', 'suspended']);
export type OrganizationStatus = z.infer<typeof organizationStatusSchema>;

/**
 * The element type of `secrets.destinations`: one exact HTTPS origin the
 * credential may be sent to, reusing the API's own origin schema.
 */
export const secretDestinationsSchema = z.array(secretOriginSchema).max(16);
export const secretKindSchema = z.enum(['static', 'oauth2']);
export type SecretKind = z.infer<typeof secretKindSchema>;
export const secretStatusSchema = z.enum(['active', 'disabled', 'retired']);
export type SecretStatus = z.infer<typeof secretStatusSchema>;
export const secretCheckStatusSchema = z.enum([
  'not-checked',
  'authorized',
  'reconnect-required',
  'unavailable',
]);
export type SecretCheckStatus = z.infer<typeof secretCheckStatusSchema>;

export const actorKindSchema = z.enum(['api-key', 'user']);
export type ActorKind = z.infer<typeof actorKindSchema>;

export const publicationVisibilitySchema = executionVisibilitySchema;
export type PublicationVisibility = z.infer<typeof publicationVisibilitySchema>;
export const publicationCopyStateSchema = z.enum(['pending', 'copied', 'failed']);
export type PublicationCopyState = z.infer<typeof publicationCopyStateSchema>;

export const executionRequestKindSchema = z.enum(['submit', 'rerun', 'grade', 'review', 'render']);
export type ExecutionRequestKind = z.infer<typeof executionRequestKindSchema>;

/**
 * The frozen trial selection of one execution: the sealed manifest when the
 * execution was materialized from one, plus the materialized trial batch.
 */
export const storedExecutionSelectionSchema = z
  .object({
    manifest: trialSelectionManifestSchema.nullable(),
    trials: z.array(trialSelectionSchema),
  })
  .strict();
const attemptInterruptionSchema = controllerInterruptionSchema;
const attemptStopProofSchema = sandboxProofSchema;
const attemptControllerNoStartSchema = controllerNoStartProofSchema;
const attemptTrialExecutionSchema = controllerTrialExecutionFailureSchema;
export const attemptFailureSchema = z.union([
  attemptInterruptionSchema,
  attemptStopProofSchema,
  attemptControllerNoStartSchema,
  attemptTrialExecutionSchema,
]);
export const trialActionKindSchema = z.enum(['grade', 'review', 'render']);
export type TrialActionKind = z.infer<typeof trialActionKindSchema>;
export const trialActionStateSchema = z.enum([
  'queued',
  'requested',
  'verified',
  'failed',
  'cancelled',
  'unknown',
]);
export type TrialActionState = z.infer<typeof trialActionStateSchema>;
