import { z } from 'zod';

/** An OFREP answer for one flag. A flag that is switched off has no value. */
export const flagAnswerSchema = z.object({ value: z.boolean().optional() });
