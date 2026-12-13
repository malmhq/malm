import { z } from 'zod';

/**
 * Three support levels, not two: `unverified` means Malm has not checked the
 * provider, which is different from a provider that cannot do the job.
 */
export const sandboxSupportSchema = z.enum(['supported', 'unsupported', 'unverified']);
export type SandboxSupport = z.infer<typeof sandboxSupportSchema>;

export const sandboxCapabilitiesSchema = z.strictObject({
  model_key_hidden: sandboxSupportSchema.describe(
    'The model key stays outside the sandbox; the provider adds it to model calls.',
  ),
  network_limits: sandboxSupportSchema.describe(
    'Trial egress can be closed or limited to an allowlist of hosts.',
  ),
  image_builds: sandboxSupportSchema.describe(
    'Malm’s prepared image, written as a Dockerfile, is built and cached here.',
  ),
  lifetime_cap: sandboxSupportSchema.describe(
    'Malm can bound how long a sandbox lives, so one left by a crash removes itself.',
  ),
});
export type SandboxCapabilities = z.infer<typeof sandboxCapabilitiesSchema>;

/** One warning in a preview: the run proceeds, and the user is told what changes. */
export const sandboxWarningSchema = z.strictObject({
  code: z.string().min(1),
  message: z.string().min(1),
  hint: z.string().min(1),
});
export type SandboxWarning = z.infer<typeof sandboxWarningSchema>;
