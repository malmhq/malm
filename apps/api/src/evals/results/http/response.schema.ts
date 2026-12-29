import { z } from 'zod';
import { trialFactsSchema } from '@malm/eval-contracts';

export const trialFactsRowSchema = z.object({
  trial_id: z.string(),
  attempt: z.number(),
  facts: trialFactsSchema,
});

export const claimTimesRowSchema = z.object({
  trial_id: z.string(),
  attempt: z.number(),
  claimed_at: z.string().nullable(),
  review_claimed_at: z.string().nullable(),
});
