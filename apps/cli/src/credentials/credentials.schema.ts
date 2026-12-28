import { z } from 'zod';

export const loginsSchema = z.record(z.string(), z.string());
export const codingClientCredentialSchema = z.object({
  status: z.enum(['available', 'missing', 'unavailable']),
  source: z.enum(['environment', 'credential_store']).optional(),
  value: z.string().optional(),
  cause: z.string().optional(),
});
