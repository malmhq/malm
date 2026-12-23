import { validateSecretPins } from '../secrets.ts';
import type { Actor, Organization } from '@malm/contracts';
import { ApiError } from '@malm/contracts';
import type { evaluationUpdateSchema, evaluationWriteSchema } from '@malm/eval-contracts';
import type { SQL } from 'drizzle-orm';
import { and, desc, eq, ilike, isNull, lt, or, sql } from 'drizzle-orm';
import { v7 as randomUUID } from 'uuid';
import type { Transaction } from '../../database/connection.ts';
import type { z } from 'zod';
import { evaluations } from '../database/tables/evaluations.ts';
import { executions } from '../database/tables/executions.ts';
import type { cursorSchema } from './definitions.schema.ts';
import { databaseEvaluationSchema, databaseEvaluationSummarySchema } from './definitions.schema.ts';
import { readListedStatus } from '../executions/history/list.ts';
import { evaluationRevisionConflict } from '../evaluation-errors.ts';

const summaryColumns = {
  id: evaluations.id,
  org_id: evaluations.org_id,
  name: evaluations.name,
  revision: evaluations.revision,
  created_by_kind: evaluations.created_by_kind,
  created_by_id: evaluations.created_by_id,
  created_at: evaluations.created_at,
  updated_at: evaluations.updated_at,
};
const columns = { ...summaryColumns, config: evaluations.config };

export const createEval = async (
  client: Transaction,
  { org, actor }: { org: Organization; actor: Actor },
  body: z.infer<typeof evaluationWriteSchema>,
) => {
  await validateSecretPins(client, org.id, body.config);
  const id = randomUUID();
  const [row] = await client
    .insert(evaluations)
    .values({
      id,
      org_id: org.id,
      config: { ...body.config, evaluation_id: id },
      created_by_kind: actor.kind,
      created_by_id: actor.id,
    })
    .returning(columns);
  return databaseEvaluationSchema.parse(row);
};

/** The last run's verdict and mark, from the same builder the executions list uses. */
const readLastOutcome = async (
  client: Transaction,
  orgId: string,
  { evaluation_id, id }: { evaluation_id: string; id: string | null },
) => {
  const last = id ? await readListedStatus(client, orgId, { evaluation_id, id }) : null;
  return {
    last_execution_verdict: last?.verdict ?? null,
    last_execution_mark: last?.mark ?? null,
  };
};

const pastCursor = (after: z.infer<typeof cursorSchema>, executedAt: SQL<Date | null>) => {
  const executed = after.last_executed_at ? new Date(after.last_executed_at) : null;
  const created = new Date(after.created_at);
  return or(
    executed ? lt(executedAt, executed) : undefined,
    executed ? isNull(executedAt) : undefined,
    and(
      executed ? eq(executedAt, executed) : isNull(executedAt),
      or(
        lt(evaluations.created_at, created),
        and(eq(evaluations.created_at, created), lt(evaluations.id, after.id)),
      ),
    ),
  );
};

/**
 * Evaluations run most recently first; never-executed ones follow, newest created first.
 * The cursor carries the full sort key, so paging stays exact across both groups.
 */
export const listEvals = async (
  client: Transaction,
  orgId: string,
  {
    limit,
    after,
    q,
  }: { limit: number; after: z.infer<typeof cursorSchema> | null; q: string | undefined },
) => {
  const lastExecution = client
    .select({ id: executions.id, status: executions.status, at: executions.created_at })
    .from(executions)
    .where(and(eq(executions.org_id, orgId), eq(executions.evaluation_id, evaluations.id)))
    .orderBy(desc(executions.created_at), desc(executions.id))
    .limit(1)
    .as('last_execution');
  const executedAt = sql<Date | null>`${lastExecution.at}`;
  const afterCursor = after ? pastCursor(after, executedAt) : undefined;
  const rows = await client
    .select({
      ...summaryColumns,
      config: evaluations.config,
      last_execution_id: lastExecution.id,
      last_execution_status: lastExecution.status,
      last_executed_at: lastExecution.at,
    })
    .from(evaluations)
    .leftJoinLateral(lastExecution, sql`true`)
    .where(
      and(
        eq(evaluations.org_id, orgId),
        q ? ilike(evaluations.name, `%${q.replaceAll(/[\\%_]/gu, '\\$&')}%`) : undefined,
        afterCursor,
      ),
    )
    .orderBy(sql`${executedAt} DESC NULLS LAST`, desc(evaluations.created_at), desc(evaluations.id))
    .limit(limit + 1);
  const items = [];
  for (const row of rows.slice(0, limit)) {
    const { last_execution_id, ...summary } = row;
    items.push(
      databaseEvaluationSummarySchema.parse({
        ...summary,
        ...(await readLastOutcome(client, orgId, {
          evaluation_id: row.id,
          id: last_execution_id,
        })),
      }),
    );
  }
  const last = items.at(-1);
  return {
    items,
    next_cursor:
      rows.length > limit && last
        ? Buffer.from(
            JSON.stringify({
              last_executed_at: last.last_executed_at,
              created_at: last.created_at,
              id: last.id,
            }),
          ).toString('base64url')
        : null,
  };
};

export const readEval = async (client: Transaction, orgId: string, id: string) => {
  const [row] = await client
    .select(columns)
    .from(evaluations)
    .where(and(eq(evaluations.org_id, orgId), eq(evaluations.id, id)));
  if (!row) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Evaluation not found.' });
  }
  return databaseEvaluationSchema.parse(row);
};

export const updateEval = async (
  client: Transaction,
  { orgId, id }: { orgId: string; id: string },
  body: z.infer<typeof evaluationUpdateSchema>,
) => {
  if (body.config.evaluation_id !== undefined && body.config.evaluation_id !== id) {
    throw new ApiError({
      status: 400,
      code: 'EVALUATION_CONFIG_INVALID',
      message: 'Configuration evaluation_id must match the resource.',
    });
  }
  await validateSecretPins(client, orgId, body.config);
  const db = client;
  const [current] = await db
    .select({ revision: evaluations.revision })
    .from(evaluations)
    .where(and(eq(evaluations.org_id, orgId), eq(evaluations.id, id)))
    .for('update');
  if (!current) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Evaluation not found.' });
  }
  const [row] = await db
    .update(evaluations)
    .set({
      config: { ...body.config, evaluation_id: id },
      revision: sql`${evaluations.revision}+1`,
      updated_at: sql`now()`,
    })
    .where(
      and(
        eq(evaluations.org_id, orgId),
        eq(evaluations.id, id),
        eq(evaluations.revision, body.expected_revision),
      ),
    )
    .returning(columns);
  if (!row) {
    throw evaluationRevisionConflict(
      'Evaluation has changed. Read its current revision before updating.',
    );
  }
  return databaseEvaluationSchema.parse(row);
};
