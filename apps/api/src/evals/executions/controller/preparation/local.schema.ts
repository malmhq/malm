import { z } from 'zod';

/** The bounded refusal a local preparation child writes as its last stderr line. */
export const localPreparationReplySchema = z
  .object({
    error: z
      .string()
      .regex(/^[A-Z][A-Z0-9_]{2,63}$/u)
      .max(64),
    message: z.string().max(4096).optional(),
  })
  .loose();
