import { z } from 'zod';
import { sha256Schema } from '../inputs.schema.ts';
import { providerPreparationSandboxSchema } from '../controller/provider.schema.ts';
import { preparationOptionsSchema, workerPreparationRequestSchema } from './owner.schema.ts';

export const controllerPreparationInvocationSchema = z
  .object({
    operation: z.enum(['prepare', 'observe', 'observe-before-launch']),
    request: workerPreparationRequestSchema,
    /** Set when the organization's sandbox is a provider: nothing then touches local Docker. */
    provider: providerPreparationSandboxSchema.optional(),
  })
  .strict();

export const preparationImageExportSchema = z
  .object({
    protocol: z.literal('preparation_image_export_v1'),
    owner: preparationOptionsSchema.shape.owner,
    candidate_sha256: sha256Schema,
    archive: z.string().startsWith('/').max(4096),
    archive_sha256: sha256Schema,
    archive_bytes: z.number().int().positive(),
    digest: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
    image_id: z.string().regex(/^sha256:[a-f0-9]{64}$/u),
    platform: z.enum(['linux/arm64', 'linux/amd64']),
  })
  .strict();
