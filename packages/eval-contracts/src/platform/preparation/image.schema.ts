import { z } from 'zod';
import { providerPreparationSandboxSchema } from '../controller/provider.schema.ts';
import { workerPreparationRequestSchema } from './owner.schema.ts';

export const controllerPreparationInvocationSchema = z
  .object({
    operation: z.enum(['prepare', 'observe', 'observe-before-launch']),
    request: workerPreparationRequestSchema,
    /** Set when the organization's sandbox is a provider: nothing then touches local Docker. */
    provider: providerPreparationSandboxSchema.optional(),
  })
  .strict();
