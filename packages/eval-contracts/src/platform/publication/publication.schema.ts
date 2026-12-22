import { z } from 'zod';
import { resourceIdSchema } from '@malm/contracts';
import { trialAttemptHistorySchema } from '../history/attempts.schema.ts';
import { evaluationResultsArtifactSchema } from '../../results/evaluation-results-artifact.schema.ts';
import { evaluationTraceArtifactSchema } from '../../results/evaluation-trace-artifact.schema.ts';
import {
  trialCellSchema,
  trialCheckSchema,
  trialCountsSchema,
  trialFactsSchema,
  trialMedianDeltasSchema,
  trialMediansSchema,
} from '../../results/trial-details.schema.ts';

export const executionVisibilitySchema = z.enum(['private', 'public']);
export const publicationCopyStateSchema = z.enum(['pending', 'copied', 'failed']);

const storedExecution = evaluationResultsArtifactSchema.shape.execution;
const responseTrial = storedExecution.shape.trials.element.extend({
  /** Requirements, then expectations, in the scenario's order. */
  checks: z.array(trialCheckSchema).optional(),
  /** From the trial's own start and finish times, so runs without `facts` have it too. */
  duration_ms: z.number().int().nonnegative().nullable(),
  /** `facts`, `medians` and `median_deltas` come together, for members' runs that recorded facts. */
  facts: trialFactsSchema.optional(),
  medians: trialMediansSchema.optional(),
  median_deltas: trialMedianDeltasSchema.optional(),
});

/** `GET /v1/orgs/{org}/executions/{execution}/results`: the stored results document plus what the server adds. */
export const executionResultsResponseSchema = evaluationResultsArtifactSchema.extend({
  execution: storedExecution.extend({
    trials: z.array(responseTrial),
    scenarios: z.array(
      storedExecution.shape.scenarios.element.extend({ status: trialCountsSchema.shape.status }),
    ),
    cells: z.array(trialCellSchema),
    /** Cells whose every trial passed. */
    cells_passed: z.number().int().nonnegative(),
    /** From the run's creation to its finish, else to when the results were written. */
    duration_ms: z.number().int().nonnegative(),
  }),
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
