import { z } from 'zod';
import { modelProviderSchema } from './model/route.schema.ts';

/** The model names each host serves. `listed: false` means this server cannot say. */
export const servedModelsSchema = z.strictObject({
  hosts: z.array(
    z.strictObject({
      host: modelProviderSchema,
      listed: z.boolean(),
      models: z.array(z.string()),
    }),
  ),
});
