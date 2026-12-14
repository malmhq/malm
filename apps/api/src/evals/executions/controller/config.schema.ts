import { z } from 'zod';
import { apiConfigShape } from '../../../config.schema.ts';
import { blankIsUnset, jsonEnv } from '../../../env.schema.ts';
import { executionControllerConfigChecks } from './config.checks.ts';
import {
  sha256Schema,
  controllerScopeSchema,
  sandboxIntentSchema,
  providerControlRequestSchema,
} from '@malm/eval-contracts';

const noCredentialsQueryOrHash = (url: URL) =>
  !url.username && !url.password && !url.search && !url.hash;
const absolute = z
  .string()
  .startsWith('/')
  .max(4096)
  .regex(/^\/[A-Za-z0-9/_.-]+$/u);
export const controllerFactSchema = z.record(z.string(), z.unknown());
export const executionControllerConfigSchema = z
  .object({
    CONTROLLER_DATABASE_URL: z.url({ protocol: /^postgres(?:ql)?$/u }),
    CONTROLLER_DATABASE_CA_PATH: absolute.default('/var/lib/malm-controller/postgres-ca.crt'),
    SECRET_KEYS_FILE: z.string().min(1).optional(),
    CONTROLLER_ID: z.uuid(),
    CONTROLLER_METRICS_PORT: z.coerce.number().int().min(1024).max(65535).default(3115),
    CONTROLLER_TRIALS_PER_RUNTIME: z.coerce.number().int().min(1).default(1),
    CONTROLLER_TRIAL_STAGING_CLEANUP: z.enum(['0', '1']).default('0'),
    CONTROLLER_STATE_DIRECTORY: absolute,
    CONTROLLER_RUNTIME_DIRECTORY: absolute,
    CONTROLLER_RUNTIME_SHA256: sha256Schema,
    CONTROLLER_PYTHON: absolute,
    /** The most sandboxes one organization may have live at once on a provider. */
    CONTROLLER_SANDBOXES_PER_ORG: z.coerce.number().int().min(1).max(64).default(4),
    /** The provider sandbox lifetime: a stop backstop, never the primary stop. */
    CONTROLLER_SANDBOX_TIMEOUT_SEC: z.coerce.number().int().min(60).max(86400).default(3600),
    /** How long a provider launch may take before the controller stops it and fails. */
    CONTROLLER_PROVIDER_START_TIMEOUT_SEC: z.coerce.number().int().min(30).max(3600).default(300),
    CONTROLLER_REHEARSAL: z.enum(['0', '1']).default('0'),
    CONTROLLER_REHEARSAL_INPUTS: absolute.optional(),
    /** Explicit local install (`malm server up`): real trials without Cloud dependencies. */
    CONTROLLER_LOCAL_INSTALL: z.enum(['0', '1']).default('0'),
    CONTROLLER_PROTECTED_ADDRESSES: jsonEnv(
      z
        .array(z.union([z.ipv4(), z.ipv6()]))
        .max(32)
        .default([]),
    ),
    CONTROLLER_REHEARSAL_MODEL_URL: z
      .url()
      .refine((value) => {
        const url = new URL(value);
        return (
          url.protocol === 'http:' &&
          z.ipv4().safeParse(url.hostname).success &&
          url.hostname.startsWith('10.68.') &&
          url.port === '8080' &&
          noCredentialsQueryOrHash(url) &&
          url.pathname === '/'
        );
      })
      .optional(),
    CONTROLLER_REHEARSAL_MODEL_KEY: z.string().min(20).max(200).optional(),
    /** Local install only: agents and reviewers call this model origin instead of the provider's, for keyless acceptance runs. */
    CONTROLLER_LOCAL_MODEL_URL: blankIsUnset(
      z.url().refine((value) => {
        const url = new URL(value);
        return url.protocol === 'http:' && value === url.origin;
      }, 'Use a plain http origin with no path, credentials, query or fragment.'),
    ),
    /** Local-only: mount a CLI-owned Claude plan Secret into each plan trial pod. */
    LOCAL_PLAN_SECRETS: z.enum(['0', '1']).default('0'),
  })
  .extend(
    apiConfigShape.pick({
      S3_ENDPOINT: true,
      S3_REGION: true,
      S3_ACCESS_KEY_ID: true,
      S3_SECRET_ACCESS_KEY: true,
      S3_BUCKET: true,
    }).shape,
  )
  .superRefine((config, context) => {
    for (const check of executionControllerConfigChecks) {
      check(config, context);
    }
  });
export type ExecutionControllerConfig = z.infer<typeof executionControllerConfigSchema>;

/** A rehearsal serves models from its fixture instead of a real provider. */
export const rehearsalModelFixture = (config: ExecutionControllerConfig) =>
  config.CONTROLLER_REHEARSAL === '1';

export const controllerStateOwnerSchema = z
  .object({
    protocol: z.literal('malm_controller_state_v1'),
    controller_id: z.uuid(),
  })
  .strict();
export const controllerLaunchFactSchema = z
  .object({
    scope: controllerScopeSchema,
    intent: sandboxIntentSchema,
    operation: providerControlRequestSchema,
  })
  .strict();
export const controllerRequestedFactSchema = z
  .object({
    scope: controllerScopeSchema,
    unit: z.string().regex(/^malm-trial-[a-f0-9]{32}$/u),
    artifact_sha256: sha256Schema,
    runtime_directory: absolute,
    placement_protocol: z.literal('journal_before_create_v1').optional(),
  })
  .strict();

export const controllerPlacementRequestedSchema = controllerLaunchFactSchema.pick({
  scope: true,
  intent: true,
});
