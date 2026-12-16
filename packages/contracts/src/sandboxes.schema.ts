import { z } from 'zod';
import { isSandboxProvider } from './sandbox-profiles.ts';
import { secretNameSchema } from './secrets.schema.ts';

export const sandboxProviderSchema = z.string().refine(isSandboxProvider);

/** The organization's choice, with the name of the secret that holds a provider's API key. */
export const sandboxSelectionSchema = z.strictObject({
  provider: sandboxProviderSchema,
  secret: secretNameSchema.nullable(),
});
export type SandboxSelection = z.infer<typeof sandboxSelectionSchema>;

/** Everything `malm sandboxes list` shows, and the result of choosing a sandbox. */
export const sandboxSettingsSchema = z.strictObject({
  selection: sandboxSelectionSchema,
  providers: z.array(sandboxProviderSchema),
});
export type SandboxSettings = z.infer<typeof sandboxSettingsSchema>;

/**
 * Choose the organization's sandbox. Local `docker` takes no secret; `e2b`
 * needs the name of an active `sandbox` secret.
 */
export const sandboxSelectSchema = z.strictObject({
  provider: z.string().min(1).max(64),
  secret: secretNameSchema.optional(),
});
export type SandboxSelect = z.infer<typeof sandboxSelectSchema>;
