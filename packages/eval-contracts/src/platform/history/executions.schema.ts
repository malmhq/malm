import { z } from 'zod';
import { executionSchema } from '../execution.schema.ts';
import { resourceIdSchema, parseJson } from '@malm/contracts';
import { evaluationListQuerySchema } from '../evaluation.schema.ts';
import {
  executionActiveStageSchema,
  executionStatusSchema,
  executionVerdictSchema,
  executionMarkSchema,
} from '../execution-status.schema.ts';

export const executionCursorSchema = z
  .object({ created_at: z.iso.datetime({ precision: 3 }), id: resourceIdSchema })
  .strict();
export const executionListQuerySchema = evaluationListQuerySchema
  .omit({ q: true })
  .extend({
    evaluation_id: resourceIdSchema.optional(),
    status: executionStatusSchema.optional(),
    /** A harness (`claude`, `codex`, `opencode`) the execution ran. */
    agent: z.string().min(1).max(120).optional(),
    /** A scenario id the execution ran. */
    scenario: z.string().min(1).max(120).optional(),
    created_after: z.iso.datetime({ precision: 3 }).optional(),
    created_before: z.iso.datetime({ precision: 3 }).optional(),
    /** Passed out of all trials, as an operator and a number from 0 to 1, for example `<0.8`. */
    passRate: z
      .string()
      .regex(/^(?:<|<=|>|>=)(?:0(?:\.\d+)?|1(?:\.0+)?)$/u)
      .optional(),
  })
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
    mark: executionMarkSchema,
    created_at: executionCursorSchema.shape.created_at,
    evaluation_name: z.string(),
    /** The version of the tested package or plugin; null when the source has none. */
    product_version: z.string().nullable(),
    /** The commit and branch the run was started for; null when none was recorded. */
    commit: z.string().nullable(),
    branch: z.string().nullable(),
    agents: z.array(
      z.object({ harness: z.string(), model: z.string(), host: z.string() }).strict(),
    ),
    trials_total: z.number().int().nonnegative(),
    /** Trials that ended, whatever the outcome. */
    trials_done: z.number().int().nonnegative(),
    /** Trials that passed; null until the execution's review ends. */
    trials_passed: z.number().int().nonnegative().nullable(),
    /** Median of the known trial durations; null when none is known. */
    p50_duration_ms: z.number().nonnegative().nullable().optional(),
  })
  .strict();
export const executionListSchema = z
  .object({
    items: z.array(executionListItemSchema).max(100),
    next_cursor: evaluationListQuerySchema.shape.cursor.unwrap().nullable(),
  })
  .strict();
