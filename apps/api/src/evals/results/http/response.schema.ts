import { z } from 'zod';
import { trialFactsSchema } from '@malm/eval-contracts';

export const trialFactsRowSchema = z.object({
  trial_id: z.string(),
  attempt: z.number(),
  facts: trialFactsSchema,
});
