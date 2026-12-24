import { z } from 'zod';
import {
  checkpointReferenceSchema,
  gradeWorkRequestSchema,
  controllerSavedStoredHeadSchema,
  sha256Schema,
  controllerActionClaimSchema,
  executionResourcesSchema,
} from '@malm/eval-contracts';

export const controllerSavedCandidateSchema = controllerActionClaimSchema.extend({
  resources: executionResourcesSchema,
});
export const automaticReviewCandidateSchema = controllerActionClaimSchema.extend({
  trial_id: z.string().min(1).max(120),
});

export const controllerSavedWorkSchema = gradeWorkRequestSchema.shape.grading_revisions.element
  .extend({
    native_checkpoint: checkpointReferenceSchema,
    baseline_checkpoint: checkpointReferenceSchema.nullable(),
    state: z.enum(['queued', 'requested', 'verified', 'failed', 'cancelled', 'unknown']),
    request_sha256: sha256Schema.nullable(),
    checkpoint: checkpointReferenceSchema.nullable(),
    outcome: controllerSavedStoredHeadSchema.nullable(),
  })
  .strict();
