import { z } from 'zod';
import { executionTrendSchema } from '@malm/eval-contracts';

const run = executionTrendSchema.shape.executions.element.pick({
  id: true,
  created_at: true,
  product_version: true,
  commit: true,
  branch: true,
  evaluation_revision: true,
});

/** One picked run; `id` is null on the single row of an evaluation with no such run. */
export const trendExecutionRowSchema = z.union([
  run.extend({
    action_revision: z.number().int(),
    finished: z.boolean(),
    scenario_ids: z.array(z.string()),
    agents: z.array(z.object({ harness: z.string(), model: z.string(), host: z.string() })),
  }),
  z.object({ id: z.null() }),
]);

export const trendTrialRowSchema = z.object({
  execution_id: z.string(),
  scenario_index: z.number().int().nonnegative(),
  agent_index: z.number().int().nonnegative(),
  verdict: z.string().nullable(),
});
