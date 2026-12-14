import { z } from 'zod';
import { sandboxLabelsSchema } from '@malm/eval-contracts';

/** What a provider review leaves in its work directory so a requeue can find its sandbox. */
export const providerReviewRecordSchema = z
  .object({ provider: z.string(), labels: sandboxLabelsSchema, key_file: z.string() })
  .strict();
