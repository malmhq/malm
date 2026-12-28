import { z } from 'zod';
import type { trialRecordSchema } from '../execution/trial-record.schema.ts';

const harborAttemptShape = {
  id: z.uuid(),
  trial_name: z.string(),
  started_at: z.iso.datetime(),
  finished_at: z.iso.datetime(),
};
const startupFailureSchema = z.object({
  ...harborAttemptShape,
  exception_info: z.object({
    exception_type: z.string().min(1).max(512),
    exception_message: z.string().min(1).max(4096),
  }),
  agent_setup: z.null(),
  agent_execution: z.null(),
  agent_result: z.null(),
  step_results: z.null(),
});
/** The agent process exited with an error, as when it is killed. Its output is not copied. */
const agentExitFailureSchema = z.object({
  ...harborAttemptShape,
  step_results: z.tuple([
    z.object({
      step_name: z.literal('task'),
      exception_info: z.object({ exception_type: z.literal('NonZeroAgentExitCodeError') }),
    }),
  ]),
});
/** A failure Harbor recorded, which stands in for the trace of a trial that has no usable one. */
export const checkpointRecordedFailureSchema = z.union([
  startupFailureSchema,
  agentExitFailureSchema,
]);
export const checkpointRecordedFailureMatches = (
  trial: z.infer<typeof trialRecordSchema>,
  failure: z.infer<typeof checkpointRecordedFailureSchema>,
) =>
  ['failed', 'cancelled'].includes(trial.status) &&
  failure.id === trial.harbor_trial_id &&
  failure.trial_name === `${trial.trial_id}__a${String(trial.attempt)}` &&
  trial.finished_at !== undefined &&
  Date.parse(failure.finished_at) >= Date.parse(failure.started_at) &&
  Date.parse(failure.finished_at) <= Date.parse(trial.finished_at);
