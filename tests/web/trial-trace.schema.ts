import { z } from 'zod';

/** The parts of two API answers the trace tests replace. */
export const traceSchema = z.looseObject({ steps: z.array(z.json()) });
export const resultsSchema = z.looseObject({
  execution: z.looseObject({ trials: z.array(z.looseObject({})) }),
});
