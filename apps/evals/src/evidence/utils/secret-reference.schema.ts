import { z } from 'zod';

/** An `env` entry of eval.json that only names where a credential lives, with no other field. */
export const secretReferenceSchema = z.union([
  z.strictObject({ secret: z.string() }),
  z.strictObject({ kind: z.literal('env'), from_env: z.string() }),
]);
