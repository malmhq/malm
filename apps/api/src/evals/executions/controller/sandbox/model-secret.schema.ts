import { z } from 'zod';

export const modelSecretRowSchema = z.array(
  z.object({
    org_id: z.uuid(),
    id: z.uuid(),
    revision: z.number().int().positive(),
    key_id: z.string().min(1),
    encrypted_token: z.string().min(1),
  }),
);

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
]);
export type ProviderSecretAnswer = z.infer<typeof providerSecretAnswerSchema>;
