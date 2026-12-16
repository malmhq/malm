import { z } from 'zod';
import { parseJson } from './serialization/canonical-json.ts';
import { sandboxProviderNames } from './sandbox-profiles.ts';
import { secretNameSchema, secretValueSchema } from './secrets.schema.ts';

export const sandboxProviderSchema = z.enum(sandboxProviderNames);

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

/**
 * A sandbox secret's stored text is one plain value (what 0.4.4 stored; the sole variable of a
 * single-credential provider) or a JSON object of variable name to value.
 */
const sandboxSecretVariablesSchema = z
  .record(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/u), secretValueSchema)
  .refine((variables) => Object.keys(variables).length > 0);
/** The text as `{ plain }` or `{ variables }`; `null` when it starts like JSON but is not a non-empty object of values. */
export const readSandboxSecretText = (text: string) => {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) {
    return { plain: trimmed };
  }
  try {
    const parsed = sandboxSecretVariablesSchema.safeParse(parseJson(trimmed));
    return parsed.success ? { variables: parsed.data } : null;
  } catch {
    return null;
  }
};
