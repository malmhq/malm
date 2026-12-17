import { z } from 'zod';
import { controllerScopeSchema } from './ownership.schema.ts';

/**
 * The bounded, control-stripped cause of one terminal launch failure. The
 * controller strips control characters and applies the message cap before it
 * persists the cause, so arbitrary driver text cannot forge log lines or grow
 * durable state.
 */
export const controllerFailureCauseSchema = z
  .object({
    code: z.string().regex(/^[A-Z][A-Z0-9_]{2,63}$/u),
    message: z.string().min(1).max(512),
    next: z.string().min(1).max(512),
  })
  .strict();
export type ControllerFailureCause = z.infer<typeof controllerFailureCauseSchema>;

/** A released attempt whose controller never recorded why its launch failed. */
export const controllerLaunchAbandonedCause = controllerFailureCauseSchema.parse({
  code: 'CONTROLLER_LAUNCH_ABANDONED',
  message: 'The controller released this attempt without recording why its launch failed.',
  next: 'Inspect the controller diagnostic receipt for this trial, then retry the execution.',
});

/** A finished task whose capture holds no agent trace; its review fails with this cause. */
export const controllerTraceMissingCause = controllerFailureCauseSchema.parse({
  code: 'TRIAL_TRACE_MISSING',
  message: 'The task finished, but its capture holds no agent trace, so it cannot be reviewed.',
  next: "Inspect this trial's trial.log for why the agent trace was not written, then rerun the trial.",
});

/** The provider refused the organization's sandbox key before any sandbox started. */
export const sandboxProviderKeyRejectedCause = controllerFailureCauseSchema.parse({
  code: 'SANDBOX_PROVIDER_KEY_REJECTED',
  message: 'The sandbox provider rejected the organization’s sandbox key, so no sandbox started.',
  next: 'Replace the sandbox secret with a valid provider key, choose it again with malm sandboxes use, then retry the execution.',
});

/** Harbor never reported a started sandbox in time; the run was stopped. */
export const sandboxStartTimeoutCause = controllerFailureCauseSchema.parse({
  code: 'SANDBOX_START_TIMEOUT',
  message: 'The sandbox provider did not start a sandbox in time, so the launch was stopped.',
  next: 'Check the provider’s status page and the sandbox secret, then retry the execution.',
});

/** The selected provider cannot give the eval something it needs. */
export const sandboxFeatureUnsupportedCause = controllerFailureCauseSchema.parse({
  code: 'SANDBOX_FEATURE_UNSUPPORTED',
  message: 'The selected sandbox provider does not support a feature this evaluation needs.',
  next: 'Choose a supported sandbox with malm sandboxes use, then retry the execution.',
});

/** A sandbox left by an interrupted launch was found and removed. */
export const sandboxOrphanRemovedCause = controllerFailureCauseSchema.parse({
  code: 'SANDBOX_ORPHAN_REMOVED',
  message:
    'A sandbox left behind by an interrupted launch was found and removed before this attempt could start.',
  next: 'Retry the execution; if it repeats, check the provider’s limits with malm sandboxes list.',
});

/** No model secret is available to keep the model key out of the provider sandbox. */
export const sandboxModelSecretMissingCause = controllerFailureCauseSchema.parse({
  code: 'SANDBOX_MODEL_SECRET_MISSING',
  message:
    'A provider run needs the organization’s model secret so the provider’s proxy can add the key; no sandbox started.',
  next: 'Add a model secret named after the provider with malm secrets add <anthropic|openai|deepseek|opencode-go> --use model, then retry the execution.',
});

/**
 * A trial that started and then ended failed. The task handoff retains why the
 * task step raised, so a captured failure never loses its cause.
 */
export const controllerTrialExecutionFailureSchema = z
  .object({
    protocol: z.literal('trial_execution_failed_v1'),
    scope: controllerScopeSchema,
    cause: controllerFailureCauseSchema,
  })
  .strict();
export const controllerTrialFailureSchema = controllerFailureCauseSchema
  .extend({
    trial_id: controllerScopeSchema.shape.trial_id,
    attempt: controllerScopeSchema.shape.attempt,
  })
  .strict();
