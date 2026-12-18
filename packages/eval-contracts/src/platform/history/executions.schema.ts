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
    try {
      const binary = atob(value.cursor.replaceAll('-', '+').replaceAll('_', '/'));
      const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
      const reencoded = btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
      if (reencoded !== value.cursor) {
        rejectCursor();
        return;
      }
      executionCursorSchema.parse(
        parseJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      );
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
    visibility: true,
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
