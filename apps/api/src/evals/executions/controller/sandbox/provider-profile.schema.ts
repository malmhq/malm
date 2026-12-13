import { z } from 'zod';

/** An active sandbox secret the controller may decrypt for its provider. */
export const sandboxSecretRowSchema = z
  .object({
    org_id: z.uuid(),
    id: z.uuid(),
    revision: z.number().int(),
    key_id: z.string(),
    encrypted_token: z.string(),
  })
  .strict();

/** The name of one active model secret; its value never leaves Malm. */
export const modelSecretNameRowSchema = z.object({ name: z.string() }).strict();

/** Every active sandbox secret row the controller may decrypt. */
export const sandboxSecretRowsSchema = z.array(sandboxSecretRowSchema);

/** Every active model secret name row. */
export const modelSecretNameRowsSchema = z.array(modelSecretNameRowSchema);
