import { z } from 'zod';
import { resourceIdSchema } from '@malm/contracts';
import { branchSchema } from '../run-git.schema.ts';

export const executionTrendQuerySchema = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(30)
      .optional()
      .describe('How many of the latest runs to return; 10 when not given.'),
    execution_id: resourceIdSchema
      .optional()
      .describe('Return this run with the latest finished run on `base_branch`.'),
    base_branch: branchSchema.optional().describe('The branch the base run was started for.'),
  })
  .strict()
  .refine(
    ({ limit, execution_id, base_branch }) =>
      (execution_id === undefined) === (base_branch === undefined) &&
      (execution_id === undefined || limit === undefined),
    'Give execution_id and base_branch together, without limit.',
  );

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
            /** The commit and branch the run was started for; null when none was recorded. */
            commit: z.string().nullable(),
            branch: z.string().nullable(),
            evaluation_revision: z.number().int().positive().nullable(),
            trials_passed: count,
            trials_failed: count,
            /** `trials_total` less passed and failed is the number of trials with no verdict. */
            trials_total: count,
          })
          .strict(),
      )
      .max(30),
    /** Only with `base_branch`: which of the runs is the base; null when the branch has none. */
    base_execution_id: resourceIdSchema.nullable().optional(),
    /** One per scenario, harness, model and host, with one point per run that had it. */
    series: z.array(
      z
        .object({
          scenario_id: z.string(),
          harness: z.string(),
          model: z.string(),
          host: z.string(),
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
