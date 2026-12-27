import { z } from 'zod';
import { modelProviderSchema } from './model/route.schema.ts';

export const aiProviderParamsSchema = z.object({ providerId: modelProviderSchema });
const disconnectedSchema = z.strictObject({
  id: modelProviderSchema,
  state: z.literal('disconnected'),
});
const savedSchema = z.strictObject({
  id: modelProviderSchema,
  state: z.enum(['connected', 'expired']),
  method: z.enum(['plan', 'key']),
  connected_at: z.iso.datetime(),
  expires_at: z.iso.datetime().optional(),
  plan_type: z.string().max(64).optional(),
  /** Since when the plan login has needed a new sign-in: a run found it refused or unable to renew. */
  sign_in_required_since: z.iso.datetime().optional(),
});
/**
 * A model provider and how the organization is connected to it. With both a plan login and an API
 * key saved, the fields describe the plan login. `expired` means that login stopped working.
 */
export const aiProviderSchema = z.discriminatedUnion('state', [disconnectedSchema, savedSchema]);
export const aiProviderListSchema = z.strictObject({
  items: z.array(aiProviderSchema),
  /** Whether this server can sign in to a Claude plan; without it Anthropic takes an API key only. */
  claude_sign_in: z.boolean(),
});
