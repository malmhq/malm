import { z } from 'zod';

/** The helper answers a read with the stored metadata, and a write with the new version. */
export const providerSecretAnswerSchema = z.union([
  z
    .object({
      action: z.literal('get'),
      found: z.boolean(),
      secret_id: z.string().min(1).optional(),
      metadata: z.record(z.string(), z.string()).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('write'),
      secret_id: z.string().min(1),
      version: z.number().int().positive(),
    })
    .strict(),
  z.object({ action: z.literal('delete') }).strict(),
]);
export type ProviderSecretAnswer = z.infer<typeof providerSecretAnswerSchema>;

/** The names and organizations of the model keys a controller pushed, kept across restarts. */
export const heldProviderSecretsSchema = z.array(
  z
    .object({
      name: z.string().min(1),
      provider: z.string().min(1),
      orgId: z.string().min(1),
      secretId: z.string(),
    })
    .strict(),
);
