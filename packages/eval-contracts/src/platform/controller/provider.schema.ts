import { z } from 'zod';
import { sha256Schema } from '../inputs.schema.ts';
import { controllerScopeSchema, sandboxLabelsSchema, sandboxSchema } from './ownership.schema.ts';

/** A Harbor sandbox provider Malm can drive, one attempt at a time. */
export const providerNameSchema = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/u);

/**
 * The model secret name, host and header a provider's proxy uses. The provider
 * holds the value; the sandbox only ever carries a placeholder.
 */
export const providerModelSecretSchema = z
  .object({
    name: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/u),
    host: z.string().regex(/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/u),
    header: z.string().regex(/^[A-Za-z0-9-]{1,64}$/u),
    /** Static text before the key in the header value, such as `Bearer `. */
    prefix: z
      .string()
      .regex(/^[A-Za-z]{0,16} ?$/u)
      .default(''),
  })
  .strict();
export type ProviderModelSecret = z.infer<typeof providerModelSecretSchema>;

/** The per-job provider settings Harbor's stock environment receives. */
export const providerSandboxSettingsSchema = z
  .object({
    provider: providerNameSchema,
    sandbox_timeout_sec: z.number().int().min(60).max(86_400),
    labels: sandboxLabelsSchema,
    model_secret: providerModelSecretSchema.optional(),
  })
  .strict();
export type ProviderSandboxSettings = z.infer<typeof providerSandboxSettingsSchema>;

/**
 * The provider sandbox one saved review or analysis runs in. The controller pushes
 * the model key to the provider first, so the sandbox holds only the proxy rule and
 * a placeholder (a plan reviewer has no key, so no rule); `key_file` names the root-only provider key the local helper reads.
 */
export const providerReviewSandboxSchema = providerSandboxSettingsSchema
  .extend({
    protocol: z.literal('controller_provider_review_v1'),
    key_file: z.string().startsWith('/').max(4096),
    session_id: z.uuid(),
    /** The machine a run's reviews share; an analysis has none and opens a sandbox of its own. */
    machine: z
      .object({
        // The longest path a Linux unix socket takes.
        socket: z.string().startsWith('/').max(107),
        reviews_at_once: z.number().int().positive(),
        memory_mb: z.number().int().positive(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ProviderReviewSandbox = z.infer<typeof providerReviewSandboxSchema>;

/**
 * The provider sandbox one preparation installs and checks the interface in. It holds
 * no model key: preparation never calls a model. `python` is the interpreter that runs
 * Harbor's provider environment.
 */
export const providerPreparationSandboxSchema = providerSandboxSettingsSchema
  .omit({ model_secret: true })
  .extend({
    key_file: z.string().startsWith('/').max(4096),
    session_id: z.uuid(),
    python: z.string().startsWith('/').max(4096),
  })
  .strict();
export type ProviderPreparationSandbox = z.infer<typeof providerPreparationSandboxSchema>;

/**
 * One controller-to-adapter request. The intent and any created sandbox are stored
 * records; `key_file` names the root-only provider key the helper may read, never
 * the key itself.
 */
export const providerControlRequestSchema = z
  .object({
    protocol: z.literal('controller_provider_v1'),
    operation: z.enum([
      'plan',
      'observe',
      'stop',
      'release',
      'discard-unstarted',
      'confirm-absent',
    ]),
    directory: z.string().startsWith('/').max(4096),
    scope: controllerScopeSchema,
    intent_id: z.uuid(),
    provider: providerNameSchema,
    labels: sandboxLabelsSchema,
    key_file: z.string().startsWith('/').max(4096).optional(),
    sandbox_timeout_sec: z.number().int().min(60).max(86_400),
    sandbox: sandboxSchema.optional(),
    acknowledgement_sha256: sha256Schema.optional(),
  })
  .strict();
export type ProviderControlRequest = z.infer<typeof providerControlRequestSchema>;

/** The provider holds no sandbox for this attempt. */
export const providerAbsentObservationSchema = z.object({ state: z.literal('absent') }).strict();

/** The provider created the sandbox and reports its identity. */
export const providerReadyObservationSchema = z
  .object({ state: z.literal('ready'), sandbox: sandboxSchema })
  .strict();

/** A provider sandbox exists or not; a created one is ready immediately. */
export const providerObservationSchema = z.discriminatedUnion('state', [
  providerAbsentObservationSchema,
  providerReadyObservationSchema,
]);
export type ProviderObservation = z.infer<typeof providerObservationSchema>;

/**
 * Proof that a sandbox's workspace was deleted, or that none existed to delete. A provider that
 * cannot find and delete a sandbox is released through Harbor only: `released_unverified`.
 */
export const providerProofSchema = z
  .object({
    state: z.enum(['released', 'released_unverified']),
    provider: providerNameSchema,
    sandbox_id: z.string().min(1).max(256).nullable(),
    acknowledgement_sha256: sha256Schema.optional(),
    observed_at: z.iso.datetime(),
  })
  .strict();
export type ProviderProof = z.infer<typeof providerProofSchema>;

/** The identity a provider sandbox reports on its trial start. */
export const providerSandboxReportSchema = z
  .object({
    kind: providerNameSchema,
    id: z.string().min(1).max(256),
    labels: sandboxLabelsSchema,
  })
  .strict();
export type ProviderSandboxReport = z.infer<typeof providerSandboxReportSchema>;

/**
 * How long one sandbox start waits for a full provider before it fails; the Python side is
 * `ROOM_WAIT_LIMIT_SEC`. Start time limits add it, so the wait never spends them.
 */
export const sandboxRoomWaitSeconds = 900;
