import { z } from 'zod';

// The parts of the results answer a test rewrites.
export const resultsSchema = z.looseObject({
  execution: z.looseObject({
    trials: z.array(
      z.looseObject({
        model: z.string(),
        scenario_id: z.string(),
        result: z.string(),
        grade_status: z.string(),
      }),
    ),
    cells: z.array(z.looseObject({ status: z.string(), trials_passed: z.number() })),
  }),
});
