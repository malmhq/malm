import { z } from 'zod';
import { httpMcpForwarderSchema } from '../../proxies/http-mcp-forwarder-route.schema.ts';
import {
  taskEnforcementSchema,
  kubernetesEnvironmentSchema,
  providerSandboxSettingsSchema,
  sandboxLabelsSchema,
} from '@malm/eval-contracts';

const text = z.string().min(1);
export const nativeSecurityProfileSchema = z.enum(['internal-local-v1', 'apparmor-v1']);

export { kubernetesEnvironmentSchema } from '@malm/eval-contracts';
export type { KubernetesEnvironment } from '@malm/eval-contracts';

// Coding-agent adapters validate their kwargs before the shared job is assembled.
export const harborAgentConfigurationSchema = z
  .object({
    import_path: text,
    model_name: text,
    resume_trajectory: z.boolean(),
    env: z.record(text, z.string()),
    kwargs: z.record(text, z.json()),
  })
  .strict();

export const harborEvaluationJobSchema = z
  .object({
    job_name: z.literal('malm-evaluation'),
    jobs_dir: text,
    n_attempts: z.number().int().positive(),
    n_concurrent_trials: z.number().int().positive(),
    quiet: z.literal(true),
    retry: z.object({ max_retries: z.literal(0) }).strict(),
    environment: z.union([
      z
        .object({
          type: z.literal('docker'),
          delete: z.literal(true),
          kwargs: z
            .object({
              malm_task_enforcement: taskEnforcementSchema.optional(),
              malm_security_profile: nativeSecurityProfileSchema.optional(),
              malm_http_probe: z.url().optional(),
              malm_mcp_route: httpMcpForwarderSchema.optional(),
              malm_stdio_probe: z
                .strictObject({ command: text, args: z.array(z.string()) })
                .optional(),
              malm_connection_check: z
                .strictObject({ command: text, args: z.array(z.string()) })
                .optional(),
              // A controller-driven local Docker run reports Malm's labels with its start.
              malm_provider: z.object({ labels: sandboxLabelsSchema }).strict().optional(),
            })
            .strict()
            .optional(),
        })
        .strict(),
      z
        .object({
          import_path: z.literal('malm_kubernetes:KubernetesEnvironment'),
          delete: z.literal(true),
          kwargs: z.object({ malm_kubernetes: kubernetesEnvironmentSchema }).strict(),
        })
        .strict(),
      z
        .object({
          type: providerSandboxSettingsSchema.shape.provider,
          delete: z.literal(true),
          kwargs: z.object({ malm_provider: providerSandboxSettingsSchema }).strict(),
        })
        .strict()
        .refine(
          (value) => value.type === value.kwargs.malm_provider.provider,
          'The job environment names the same sandbox provider as its settings.',
        ),
    ]),
    verifier: z.object({ disable: z.literal(true) }).strict(),
    agents: z.array(harborAgentConfigurationSchema).min(1),
    tasks: z.array(z.object({ path: text }).strict()).min(1),
  })
  .strict();
