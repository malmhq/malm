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

/** One credential variable, enough to render its field in a setup form. */
const sandboxCredentialInfoSchema = z.strictObject({
  name: z.string(),
  description: z.string(),
  createAt: z.string(),
  /** The source of the regular expression a valid value matches; `null` when any value is accepted. */
  shape: z.string().nullable(),
  required: z.boolean(),
});

/** One provider's public profile and whether this organization can use it now. */
export const sandboxProviderInfoSchema = z.strictObject({
  name: sandboxProviderSchema,
  credentials: z.array(sandboxCredentialInfoSchema),
  options: z.strictObject({ secretNameMax: z.number().int().positive() }),
  keepsKeyOut: z.boolean(),
  capsLifetime: z.boolean(),
  canFindAndDelete: z.boolean(),
  runLive: z.string().nullable(),
  /** The selected secret, an active secret that names the variables, or an unselected plain key matching the provider's own key shape, holds them all; or the provider needs none. */
  ready: z.boolean(),
  /** The name of the secret that makes it ready; `null` for a provider that needs none or is not ready. */
  secret: secretNameSchema.nullable(),
  /** Why it is not ready; `variables_missing` also covers a plain key stored but not selected for this provider, and `server_key_unavailable` a stored secret the server cannot decrypt. `null` when ready. */
  blocker: z.enum(['secret_missing', 'variables_missing', 'server_key_unavailable']).nullable(),
});
export type SandboxProviderInfo = z.infer<typeof sandboxProviderInfoSchema>;

/** Everything `malm sandboxes list` shows, and the result of choosing a sandbox. */
export const sandboxSettingsSchema = z.strictObject({
  /** The saved choice; its provider is a plain string because a version may no longer offer it. */
  selection: z.strictObject({ provider: z.string(), secret: secretNameSchema.nullable() }),
  providers: z.array(sandboxProviderInfoSchema),
  /** The chosen provider rejected the saved key in the last run since it was saved. */
  rejected: z.boolean(),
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
