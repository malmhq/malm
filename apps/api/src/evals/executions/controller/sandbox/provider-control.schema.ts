import { z } from 'zod';

/** The helper found the sandbox and reports its provider id and Malm labels. */
export const providerControlFoundSandboxSchema = z
  .object({
    found: z.literal(true),
    sandbox_id: z.string().min(1).max(256),
    labels: z.record(z.string(), z.string()),
  })
  .strict();

/** The helper holds no sandbox matching the request. */
export const providerControlNotFoundSchema = z.object({ found: z.literal(false) }).strict();

/** The helper's answer for a sandbox lookup. */
export const providerControlFoundSchema = z.discriminatedUnion('found', [
  providerControlFoundSandboxSchema,
  providerControlNotFoundSchema,
]);

/** The helper's answer for a confirmed kill. */
export const providerControlKillSchema = z.object({ stopped: z.boolean() }).strict();
