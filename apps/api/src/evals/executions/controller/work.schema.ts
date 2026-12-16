import { z } from 'zod';
import {
  mtestEvalConfigSchema,
  preparedEvalCandidateSchema,
  trialSelectionSchema,
  executionResourcesSchema,
  trialSelectionManifestSchema,
  inputReferenceSchema,
  workRequestSchema,
} from '@malm/eval-contracts';

export const controllerWorkRowSchema = z.object({
  evaluation_id: z.uuid(),
  input_manifest: inputReferenceSchema,
  config: mtestEvalConfigSchema,
  candidate: preparedEvalCandidateSchema,
  selection: z.array(trialSelectionSchema),
  selection_manifest: trialSelectionManifestSchema.nullable(),
  resources: executionResourcesSchema,
  work_request: workRequestSchema,
});

export const controllerTraceparentRowSchema = z.object({ traceparent: z.string().nullable() });
