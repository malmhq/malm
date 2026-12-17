import { z } from 'zod';

/** One line the OpenCode stub of `commands.test.ts` records about how it was started. */
export const stubCallSchema = z.object({
  args: z.array(z.string()),
  cwd: z.string(),
  pid: z.number(),
  env: z.record(z.string(), z.string()),
});
