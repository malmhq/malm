import { z } from 'zod';
import { resourceIdSchema } from '@malm/contracts';
import { trialAttemptHistorySchema } from '../history/attempts.schema.ts';
import { evaluationResultsArtifactSchema } from '../../results/evaluation-results-artifact.schema.ts';
import { evaluationTraceArtifactSchema } from '../../results/evaluation-trace-artifact.schema.ts';
import {
  trialCheckSchema,
  trialFactsSchema,
  trialMediansSchema,
} from '../../results/trial-details.schema.ts';

export const executionVisibilitySchema = z.enum(['private', 'public']);
export const publicationCopyStateSchema = z.enum(['pending', 'copied', 'failed']);

const storedExecution = evaluationResultsArtifactSchema.shape.execution;
const responseTrial = storedExecution.shape.trials.element.extend({
  /** Requirements, then expectations, in the scenario's order. */
  checks: z.array(trialCheckSchema).optional(),
  facts: trialFactsSchema.optional(),
  medians: trialMediansSchema.optional(),
});

/** `GET /v1/orgs/{org}/executions/{execution}/results`: the stored results document plus what the server adds. */
export const executionResultsResponseSchema = evaluationResultsArtifactSchema.extend({
  execution: storedExecution.extend({ trials: z.array(responseTrial) }),
});

/** `GET /v1/orgs/{org}/executions/{execution}/traces/{trial}`: one trial's trace. */
export const executionTraceResponseSchema = evaluationTraceArtifactSchema;

export const executionResultsParamsSchema = z
  .object({ orgId: resourceIdSchema, executionId: resourceIdSchema })
  .strict();
export const executionTraceParamsSchema = executionResultsParamsSchema
  .extend({ trialId: trialAttemptHistorySchema.shape.trial_id.regex(/^[a-zA-Z0-9-]+$/u) })
  .strict();

/** `PUT /v1/orgs/{org}/executions/{execution}/visibility` body. */
export const executionVisibilityRequestSchema = z
  .object({ visibility: executionVisibilitySchema })
  .strict();
/** The run's visibility and the state of its public copy (`null`: never published). */
export const executionVisibilityResponseSchema = z
  .object({
    visibility: executionVisibilitySchema,
    copy_state: publicationCopyStateSchema.nullable(),
  })
  .strict();
