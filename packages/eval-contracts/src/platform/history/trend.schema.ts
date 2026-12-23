import { z } from 'zod';
import { resourceIdSchema } from '@malm/contracts';

export const executionTrendQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(30)
      .default(10)
      .describe('How many of the latest runs to return.'),
  })
  .strict();

const count = z.number().int().nonnegative();

export const executionTrendSchema = z
  .object({
    /** The latest runs whose trials have all ended, oldest first. */
    executions: z
      .array(
        z
          .object({
            id: resourceIdSchema,
            created_at: z.iso.datetime({ precision: 3 }),
            /** The version of the tested package or plugin; null when the source has none. */
            product_version: z.string().nullable(),
            evaluation_revision: z.number().int().positive().nullable(),
            trials_passed: count,
            trials_failed: count,
            /** `trials_total` less passed and failed is the number of trials with no verdict. */
            trials_total: count,
          })
          .strict(),
      )
      .max(30),
    /** One per scenario, agent and model, with one point per run that had it. */
    series: z.array(
      z
        .object({
          scenario_id: z.string(),
          kind: z.string(),
          model: z.string(),
          points: z.array(
            z
              .object({
                execution_id: resourceIdSchema,
                passed: count,
                failed: count,
                total: count,
              })
              .strict(),
          ),
        })
        .strict(),
    ),
  })
  .strict();
