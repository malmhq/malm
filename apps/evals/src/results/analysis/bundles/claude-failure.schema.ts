import { z } from 'zod';

// Claude Code's `--output-format json` result; only the fields that explain a failure.
export const claudeFailureSchema = z.object({
  is_error: z.literal(true),
  result: z.string().optional(),
  subtype: z.string().optional(),
  stop_reason: z.string().nullish(),
  num_turns: z.number().optional(),
});
