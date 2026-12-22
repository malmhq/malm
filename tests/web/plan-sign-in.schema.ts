import { z } from 'zod';

export const startedSchema = z.object({ id: z.string() });
export const createdKeySchema = z.object({ key: z.string() });
export const rowSchema = z.record(z.string(), z.unknown());
export const secretRowsSchema = z.object({ items: z.array(rowSchema) });
export const storedSecretSchema = z.object({
  org_id: z.string(),
  id: z.string(),
  revision: z.number(),
  key_id: z.string(),
  encrypted_token: z.string(),
});
