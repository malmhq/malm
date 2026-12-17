import { z } from 'zod';

/** One line the OpenCode stub of `commands.test.ts` records about how it was started. */
export const stubRunSchema = z.object({
  args: z.array(z.string()),
  data: z.string(),
  cwd: z.string(),
  pid: z.number(),
});
