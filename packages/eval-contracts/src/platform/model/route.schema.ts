import { z } from 'zod';
export const modelProviderSchema = z.enum(['anthropic', 'openai', 'deepseek', 'opencode-go']);

/** The environment variable a person exports when adding each provider's key. */
export const modelKeyVariable: Record<z.infer<typeof modelProviderSchema>, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  deepseek: 'DEEPSEEK_API_KEY',
  'opencode-go': 'OPENCODE_API_KEY',
};

export const modelRouteSchema = z
  .object({
    provider: modelProviderSchema,
    model: z.string().min(1).max(120),
  })
  .strict();
