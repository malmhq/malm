import { z } from 'zod';

export const publishOutputSchema = z.object({
  data: z.object({ visibility: z.string() }),
  next: z.string(),
});
