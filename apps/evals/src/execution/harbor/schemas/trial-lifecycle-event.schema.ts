import { z } from 'zod';
import { providerSandboxReportSchema } from '@malm/eval-contracts';

// Facts reported by Harbor, not a second definition of Malm trial records.
const fields = { harbor_trial_id: z.uuid(), timestamp: z.iso.datetime() };
export const trialStartedSchema = z
  .object({
    ...fields,
    event: z.literal('trial_started'),
    trial_id: z.string().regex(/^scenario-\d+-coding-agent-\d+-repeat-\d+$/u),
    attempt: z.number().int().positive(),
    scenario_id: z.string().min(1),
    coding_agent_index: z.number().int().nonnegative(),
    harbor_directory: z.string().min(1),
    /** A provider sandbox reports the identity it created. */
    sandbox: providerSandboxReportSchema.optional(),
  })
  .strict();
/** A provider creates its sandbox after the start hook; this reports it for the grant. */
export const trialSandboxSchema = trialStartedSchema
  .omit({ event: true, scenario_id: true, coding_agent_index: true, sandbox: true })
  .extend({
    event: z.literal('trial_sandbox'),
    sandbox: providerSandboxReportSchema,
  })
  .strict();
export const trialCancelledSchema = z
  .object({ ...fields, event: z.literal('trial_cancelled') })
  .strict();
export const trialFinishedSchema = z
  .object({
    ...fields,
    event: z.literal('trial_finished'),
    execution_failed: z.boolean(),
    observed_coding_agent_version: z.string().min(1).optional(),
    /** Time spent waiting for a full sandbox provider; the trial's duration leaves it out. */
    room_wait_ms: z.number().int().nonnegative().optional(),
    /** The sandbox could not install the interface; this is a setup failure, not a grade. */
    setup_failure: z
      .object({
        code: z.literal('TRIAL_SETUP_FAILED'),
        log: z.string().max(8192),
      })
      .strict()
      .optional(),
  })
  .strict();

export const harborLifecycleEventSchema = z.discriminatedUnion('event', [
  trialStartedSchema,
  trialCancelledSchema,
  trialFinishedSchema,
]);
