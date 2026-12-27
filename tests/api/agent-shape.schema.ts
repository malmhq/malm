import { executionBlockerSchema, servedModelsSchema } from '@malm/eval-contracts';
import { z } from 'zod';

export const blockedSchema = z.object({
  trial_count: z.number(),
  models_not_checked: z.array(z.string()),
  blockers: z.array(executionBlockerSchema),
});
export const modelsEnvelopeSchema = z.object({ data: servedModelsSchema });

export const olderAddressSchema = z.object({ port: z.number() });
export const previewSchema = z.looseObject({
  models_not_checked: z.array(z.string()),
  blockers: z.array(z.looseObject({ fix: z.looseObject({}) })),
});
