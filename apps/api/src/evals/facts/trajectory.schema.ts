import { z } from 'zod';

const tokens = z.number().int().nonnegative().nullish();
const extraSchema = z
  .object({
    cache_creation_input_tokens: tokens,
    cache_creation: z.object({ ephemeral_1h_input_tokens: tokens }).nullish(),
    cache_write_input_tokens: tokens,
    cache_write_tokens: tokens,
    reasoning_tokens: tokens,
  })
  .nullish();
export const metricsSchema = z.object({
  prompt_tokens: tokens,
  completion_tokens: tokens,
  cached_tokens: tokens,
  extra: extraSchema,
});

/** The parts of a Harbor trajectory the facts are counted from. */
export const trajectorySchema = z.object({
  agent: z.object({
    name: z.enum(['claude-code', 'codex', 'opencode']),
    model_name: z.string().nullish(),
  }),
  steps: z.array(
    z.object({
      source: z.string(),
      model_name: z.string().nullish(),
      tool_calls: z.array(z.unknown()).nullish(),
      metrics: metricsSchema.nullish(),
    }),
  ),
  final_metrics: z
    .object({
      total_prompt_tokens: tokens,
      total_completion_tokens: tokens,
      total_cached_tokens: tokens,
    })
    .nullish(),
});

/** A retained trajectory before it is read; a shape the facts cannot use counts as none. */
export const recordedSchema = z.json();
