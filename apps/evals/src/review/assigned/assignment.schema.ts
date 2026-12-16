import { z } from 'zod';
import { resourceIdSchema } from '@malm/contracts';
import { evalAgentSchema } from '@malm/eval-contracts';
import { assignedGradingSchema } from '../../grading/assigned/assignment.schema.ts';
import { reviewStateReferenceSchema } from '../../storage/review/state-reference.schema.ts';
export const assignedReviewSchema = assignedGradingSchema
  .safeExtend({
    request_id: resourceIdSchema,
    /** The agent that reviews these trials, resolved at submission. */
    reviewer: evalAgentSchema,
    trials: z
      .array(
        assignedGradingSchema.shape.trials.element
          .omit({ judge_state: true })
          .extend({ source_state: reviewStateReferenceSchema })
          .strict(),
      )
      .min(1),
  })
  .strict();
export type AssignedReview = z.infer<typeof assignedReviewSchema>;
