import { z } from 'zod';
import { analystOutputSchema, executionResultsResponseSchema } from '@malm/eval-contracts';

/** What the drawing thread is given. */
export const reportInputSchema = z.object({
  name: z.string(),
  results: executionResultsResponseSchema,
  analysis: z
    .object({
      current: z.boolean(),
      output: z.object({
        findings: analystOutputSchema.shape.findings,
        recommendations: analystOutputSchema.shape.recommendations,
      }),
    })
    .optional(),
  webOrigin: z.string().optional(),
});
