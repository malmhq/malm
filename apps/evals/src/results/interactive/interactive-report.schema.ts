import { z } from 'zod';
import {
  controllerSavedTrialCheckpointSchema,
  controllerTrialCheckpointSchema,
  hostedEvalConfigSchema,
  trialRecordSchema,
} from '@malm/eval-contracts';

export const retainedCheckpointSchema = z.union([
  controllerSavedTrialCheckpointSchema,
  controllerTrialCheckpointSchema,
]);
/** What the controller stages for a selected trial that has no checkpoint. */
export const noEvidenceTrialSchema = z
  .object({
    trial: trialRecordSchema,
    scenario: hostedEvalConfigSchema.shape.scenarios.element,
    agent: hostedEvalConfigSchema.shape.agents.shape.trials.element,
  })
  .strict();
export const metricsSchema = z.object({
  final_metrics: z.object({
    total_prompt_tokens: z.number().int().nonnegative(),
    total_completion_tokens: z.number().int().nonnegative(),
    total_cached_tokens: z.number().int().nonnegative().nullish(),
  }),
});
