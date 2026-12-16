import { z } from 'zod';
import { executionSchema } from '../execution.schema.ts';
import { resourceIdSchema, parseJson } from '@malm/contracts';
import { evaluationListQuerySchema } from '../evaluation.schema.ts';
import { executionActiveStageSchema, executionVerdictSchema } from '../execution-status.schema.ts';

export const executionCursorSchema = z
  .object({ created_at: z.iso.datetime({ precision: 3 }), id: resourceIdSchema })
  .strict();
export const executionListQuerySchema = evaluationListQuerySchema
  .extend({ evaluation_id: resourceIdSchema.optional() })
  .superRefine((value, context) => {
    if (!value.cursor) {
      return;
    }
    const rejectCursor = () => {
      context.addIssue({ code: 'custom', path: ['cursor'], message: 'Invalid execution cursor.' });
    };
    const bytes = Buffer.from(value.cursor, 'base64url');
    if (bytes.toString('base64url') !== value.cursor) {
      rejectCursor();
      return;
    }
    try {
      executionCursorSchema.parse(parseJson(bytes.toString('utf8')));
    } catch {
      rejectCursor();
    }
  });
export const executionListItemSchema = z
  .object(executionSchema.shape)
  .pick({
    id: true,
    evaluation_id: true,
    status: true,
    created_at: true,
  })
  .extend({
    stage: executionActiveStageSchema,
    verdict: executionVerdictSchema.nullable(),
    created_at: executionCursorSchema.shape.created_at,
  })
  .strict();
export const executionListSchema = z
  .object({
    items: z.array(executionListItemSchema).max(100),
    next_cursor: evaluationListQuerySchema.shape.cursor.unwrap().nullable(),
  })
  .strict();
