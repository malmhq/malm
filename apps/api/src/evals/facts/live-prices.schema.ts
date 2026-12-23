import { z } from 'zod';

// models.dev/api.json is external data: only the fields priced from are read.

/** USD per million tokens. The cap rejects a list in another unit. */
const rate = z.number().nonnegative().max(10_000);

const rateFields = {
  input: rate,
  output: rate,
  cache_read: rate.optional(),
  cache_write: rate.optional(),
};

export const liveCostSchema = z.object({
  ...rateFields,
  /** The saved price holds one long-context tier, so a model with more is not priced from here. */
  tiers: z
    .array(
      z.object({
        ...rateFields,
        tier: z.object({ type: z.literal('context'), size: z.number().int().positive() }),
      }),
    )
    .max(1)
    .optional(),
  /** Mirrors a tier. Alone, it does not say where the tier starts. */
  context_over_200k: z.unknown().optional(),
});

export const liveListSchema = z.record(
  z.string(),
  z.object({ models: z.record(z.string(), z.object({ cost: z.unknown().optional() })) }),
);
