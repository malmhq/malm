import { z } from 'zod';
import { actorSchema, parseJson, resourceIdSchema } from '@malm/contracts';
import {
  evaluationSchema,
  evaluationListItemSchema,
  executionStatusSchema,
  executionVerdictSchema,
  executionMarkSchema,
  hostedEvalConfigSchema,
} from '@malm/eval-contracts';
import { createSelectSchema } from 'drizzle-zod';
import { evaluations } from '../database/tables/evaluations.ts';

export const evaluationParamsSchema = z
  .object({ orgId: resourceIdSchema, evaluationId: resourceIdSchema })
  .strict();

export const databaseEvaluationSchema = createSelectSchema(evaluations, {
  id: resourceIdSchema,
  org_id: resourceIdSchema,
  config: hostedEvalConfigSchema,
  revision: z.number().int().positive(),
})
  .pick({
    id: true,
    org_id: true,
    name: true,
    config: true,
    revision: true,
    created_by_kind: true,
    created_by_id: true,
    created_at: true,
    updated_at: true,
  })
  .transform(({ created_at, updated_at, revision, created_by_kind, created_by_id, ...row }) =>
    evaluationSchema.parse({
      ...row,
      revision,
      created_by: actorSchema.parse({ kind: created_by_kind, id: created_by_id }),
      created_at: created_at.toISOString(),
      updated_at: updated_at.toISOString(),
    }),
  );
export const databaseEvaluationSummarySchema = createSelectSchema(evaluations, {
  config: hostedEvalConfigSchema,
})
  .pick({
    id: true,
    org_id: true,
    name: true,
    config: true,
    revision: true,
    created_by_kind: true,
    created_by_id: true,
    created_at: true,
    updated_at: true,
  })
  .extend({
    last_execution_status: executionStatusSchema.nullable(),
    last_execution_verdict: executionVerdictSchema.nullable(),
    last_execution_mark: executionMarkSchema.nullable(),
    last_executed_at: z.date().nullable(),
  })
  .transform(
    ({
      created_at,
      updated_at,
      revision,
      created_by_kind,
      created_by_id,
      config,
      last_executed_at,
      ...row
    }) =>
      evaluationListItemSchema.parse({
        ...row,
        revision,
        scenario_count: config.scenarios.length,
        agents: config.agents.trials.map(({ harness, model, host }) => ({ harness, model, host })),
        last_executed_at: last_executed_at?.toISOString() ?? null,
        created_by: actorSchema.parse({ kind: created_by_kind, id: created_by_id }),
        created_at: created_at.toISOString(),
        updated_at: updated_at.toISOString(),
      }),
  );

export const cursorSchema = z
  .object({
    last_executed_at: z.iso.datetime().nullable(),
    created_at: z.iso.datetime(),
    id: resourceIdSchema,
  })
  .strict();
export const encodedCursorSchema = z.string().transform((value, context) => {
  try {
    return cursorSchema.parse(parseJson(Buffer.from(value, 'base64url').toString('utf8')));
  } catch {
    context.addIssue({ code: 'custom', message: 'Invalid pagination cursor.' });
    return z.NEVER;
  }
});
