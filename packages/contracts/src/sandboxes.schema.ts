import { z } from 'zod';
import { secretNameSchema } from './secrets.schema.ts';

/** Harbor's own local Docker environment: the default sandbox. */
export const dockerSandboxProvider = 'docker';
/** Sandboxes that run on the server's own machine and take no provider secret. */
export const localSandboxProviders: readonly SandboxProvider[] = [dockerSandboxProvider];

/**
 * The only sandboxes Malm offers: Harbor's local `docker` environment, E2B and SlashInfra.
 */
export const sandboxProviderNames = ['docker', 'e2b', 'slashinfra'] as const;
export const sandboxProviderSchema = z.enum(sandboxProviderNames);
export type SandboxProvider = z.infer<typeof sandboxProviderSchema>;
export const isSandboxProvider = (value: string): value is SandboxProvider =>
  sandboxProviderSchema.safeParse(value).success;

/**
 * The one fact each sandbox declares about credentials: whether its proxy can add a
 * model-key header for a host, so an API key never has to enter the sandbox.
 */
export const sandboxHeaderProxy: Record<SandboxProvider, boolean> = {
  docker: false,
  e2b: true,
  slashinfra: true,
};

/** The environment variable each provider's SDK reads its API key from; none for local sandboxes. */
export const sandboxProviderKeyEnv: Record<SandboxProvider, string | null> = {
  docker: null,
  e2b: 'E2B_API_KEY',
  slashinfra: 'SI_API_KEY',
};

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
