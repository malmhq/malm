import { z } from 'zod';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import { assignedExecutionSchema } from './assignment.schema.ts';
import { controllerScopeSchema } from './ownership.schema.ts';
import { controllerFailureCauseSchema } from './failure.schema.ts';
import { providerSandboxReportSchema } from './provider.schema.ts';
import { controllerNoStartHostSchema } from './runtime-host.schema.ts';

export const controllerRuntimeGroupSchema = z
  .array(controllerScopeSchema)
  .min(2)
  .refine(
    ([first, ...rest]) =>
      Boolean(first) &&
      rest.every(
        (scope) =>
          scope.org_id === first?.org_id &&
          scope.execution_id === first.execution_id &&
          scope.request_id === first.request_id &&
          scope.controller_id === first.controller_id,
      ) &&
      new Set([first, ...rest].map((scope) => scope?.trial_id)).size === rest.length + 1,
    'Runtime members must be distinct trials from one owned execution request.',
  );

export const controllerRuntimeGroupId = (members: z.infer<typeof controllerRuntimeGroupSchema>) =>
  canonicalJson(
    toJsonValue([...members].sort((left, right) => left.trial_id.localeCompare(right.trial_id))),
  ).hash.slice(0, 32);

export const controllerRuntimeResultSchema = z
  .object({
    execution_id: controllerScopeSchema.shape.execution_id,
    status: z.enum(['completed', 'failed', 'cancelled']),
    resources: z
      .object({
        memory_max: z.string(),
        swap_max: z.string(),
        pids_max: z.string(),
        cpu_max: z.string(),
        memory_peak: z.string(),
      })
      .strict(),
  })
  .strict();
export type ControllerRuntimeResult = z.infer<typeof controllerRuntimeResultSchema>;

export const controllerAgentActivitySchema = z
  .object({
    harbor_trial_id: z.uuid(),
    phase: z.enum(['task', 'debrief']),
    active: z.boolean(),
  })
  .strict();
export type ControllerAgentActivity = z.infer<typeof controllerAgentActivitySchema>;

/**
 * A provider runtime reports the sandbox it created with its start. Harbor creates
 * it, so the controller records the reported identity instead of placing anything.
 */
export const controllerProviderTrialStartSchema = z
  .object({
    protocol: z.literal('controller_provider_v1'),
    request_id: z.uuid(),
    event: z.literal('trial_start'),
    trial_id: controllerScopeSchema.shape.trial_id,
    attempt: controllerScopeSchema.shape.attempt,
    harbor_trial_id: z.uuid(),
    harbor_directory: z.string().startsWith('/').max(4096),
    sandbox: providerSandboxReportSchema,
  })
  .strict();
export const controllerProviderTrialCompletedSchema = controllerProviderTrialStartSchema
  .omit({ harbor_directory: true, sandbox: true })
  .extend({
    event: z.literal('trial_completed'),
    resources: controllerRuntimeResultSchema.shape.resources,
  })
  .strict();
export const controllerProviderRuntimeRequestSchema = z.discriminatedUnion('event', [
  controllerProviderTrialStartSchema,
  controllerProviderTrialCompletedSchema,
]);
export type ControllerProviderRuntimeRequest = z.infer<
  typeof controllerProviderRuntimeRequestSchema
>;
export const controllerProviderRuntimeReplySchema = z
  .object({
    protocol: z.literal('controller_provider_v1'),
    request_id: z.uuid(),
    status: z.enum(['recorded', 'denied']),
    reason: z.enum(['cancelled', 'unavailable', 'uncertain']).optional(),
  })
  .strict();
export type ControllerProviderRuntimeReply = z.infer<typeof controllerProviderRuntimeReplySchema>;

/** The provider runtime child's invocation. */
export const controllerProviderRuntimeInvocationSchema = z
  .object({
    protocol: z.literal('controller_provider_v1'),
    assignment: assignedExecutionSchema,
    scope: controllerScopeSchema,
    socket_path: z.string().startsWith('/').max(100).optional(),
  })
  .strict();
export type ControllerProviderRuntimeInvocation = z.infer<
  typeof controllerProviderRuntimeInvocationSchema
>;

export const controllerNoStartProofSchema = z
  .object({
    protocol: z.literal('controller_no_start_v1'),
    scope: controllerScopeSchema,
    runtime_group: controllerRuntimeGroupSchema.optional(),
    workspace_absent: z.literal(true),
    /** `unconfirmed`: the provider cannot find a sandbox by label, so none was checked for. */
    placement: z.enum(['not_requested', 'removed', 'unconfirmed']),
    host: controllerNoStartHostSchema,
    /** The launch failure that ended this attempt; absent on an unrecorded release. */
    cause: controllerFailureCauseSchema.optional(),
    observed_at: z.iso.datetime(),
  })
  .strict();
