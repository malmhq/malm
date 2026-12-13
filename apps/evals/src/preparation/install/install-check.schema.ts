import { z } from 'zod';

/** The captured streams an exec failure carries, when it carries them. */
export const execFailureStreamsSchema = z.object({
  stdout: z.string().optional(),
  stderr: z.string().optional(),
});
