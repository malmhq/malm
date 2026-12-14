import { z } from 'zod';
import { resourceIdSchema } from '@malm/contracts';

export const executionIdSchema = z.object({ execution: resourceIdSchema }).strict();
export const executionIdsSchema = executionIdSchema
  .extend({ evaluation: resourceIdSchema })
  .strict();
export const optionalTimeoutSecondsSchema = z.coerce
  .number()
  .int()
  .min(1)
  .max(2_147_483)
  .optional();
export const watchOptionsSchema = executionIdSchema
  .extend({
    request: resourceIdSchema.optional(),
    details: z.boolean().default(false),
    interval: z.coerce.number().int().min(1).max(30).default(2),
    timeout: optionalTimeoutSecondsSchema,
  })
  .strict();
