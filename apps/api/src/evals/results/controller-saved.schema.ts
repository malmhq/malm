import { z } from 'zod';
import {
  controllerSavedStoredHeadSchema,
  checkpointReferenceSchema,
  hostedEvalConfigSchema,
  preparedEvalCandidateSchema,
  inputReferenceSchema,
} from '@malm/eval-contracts';

export const controllerSavedResultRowSchema = z.object({
  config: hostedEvalConfigSchema,
  candidate: preparedEvalCandidateSchema,
  input_manifest: inputReferenceSchema,
  native_checkpoint: checkpointReferenceSchema,
  checkpoint: checkpointReferenceSchema,
  outcome: controllerSavedStoredHeadSchema,
  grade_id: z.uuid(),
});

export const controllerSavedGradeRowSchema = z.object({ grade_id: z.uuid() });
