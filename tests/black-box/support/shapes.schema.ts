/** The CLI's `--json` shapes as black-box tests read them: only the fields a test judges. */
import { z } from 'zod';

export const envelopeSchema = z.looseObject({
  ok: z.boolean(),
  data: z.unknown().optional(),
  next: z.string().optional(),
  error: z
    .looseObject({ code: z.string(), message: z.string(), hint: z.string().optional() })
    .optional(),
});

export const serverStatusSchema = z.looseObject({ api: z.looseObject({ reachable: z.boolean() }) });
export const serverDownSchema = z.looseObject({ removed: z.boolean() });
export const setupSchema = z.looseObject({ evaluation_id: z.string().min(1) });
export const executeSchema = z.looseObject({
  execution: z.looseObject({ execution_id: z.string().min(1), status: z.string() }),
});

export const showSchema = z.looseObject({
  execution: z.looseObject({
    status: z.string(),
    stage: z.string(),
    stages: z.looseObject({
      trials: z.looseObject({ state: z.string() }),
      review: z.looseObject({ state: z.string() }),
      analysis: z.looseObject({ state: z.string() }),
    }),
    verdict: z.string().nullish(),
  }),
});

export const resultsSchema = z.looseObject({ verdict: z.string().nullish() });
export const downloadSchema = z.looseObject({ complete: z.boolean() });

/** The `.malm-download.json` receipt beside each downloaded trial. */
export const receiptSchema = z.looseObject({
  complete: z.boolean(),
  manifest: z.looseObject({
    files: z.array(z.looseObject({ path: z.string(), bytes: z.number().int().nonnegative() })),
  }),
});
