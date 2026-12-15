import { z } from 'zod';
import { evalConfigSchema } from '@malm/eval-contracts';

export const savedEnvironmentSchema = z.object({
  config: z.object({
    env: evalConfigSchema.shape.env,
    agents: evalConfigSchema.shape.agents,
  }),
});
export const isoDateTimeSchema = z.iso.datetime({ offset: true });
