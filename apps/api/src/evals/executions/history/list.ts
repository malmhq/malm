import { evaluations } from '../../database/tables/evaluations.ts';
import { and, eq, sql } from 'drizzle-orm';
import type { Transaction } from '../../../database/connection.ts';
import type { z } from 'zod';
import { parseJson, ApiError } from '@malm/contracts';
import { executionListItemSchema, executionCursorSchema } from '@malm/eval-contracts';
import type { executionListQuerySchema } from '@malm/eval-contracts';
import { readExecutionRow } from '../records.ts';
import { readExecutionStatus } from './execution-status.ts';

const executionKeySchema = executionListItemSchema.pick({
  id: true,
  evaluation_id: true,
  created_at: true,
});

const requireEvaluation = async (client: Transaction, org: string, evaluation: string) => {
  const found = await client
    .select({ exists: sql`1` })
    .from(evaluations)
    .where(and(eq(evaluations.org_id, org), eq(evaluations.id, evaluation)));
  if (!found.length) {
    throw new ApiError(404, 'NOT_FOUND', 'Evaluation not found.');
  }
};

/** One brief row: the status object's stage and verdict come from the same builder as a full read. */
const listItem = async (client: Transaction, org: string, row: unknown) => {
  const { id, evaluation_id, created_at } = executionKeySchema.parse(row);
  const execution = await readExecutionRow(client, org, evaluation_id, id);
  if (!execution) {
    return null;
  }
  const { stage, verdict } = await readExecutionStatus(client, {
    org,
    evaluation: evaluation_id,
    execution,
  });
  return executionListItemSchema.parse({
    id,
    evaluation_id,
    status: execution.status,
    stage,
    verdict,
    created_at,
  });
};

const decodeCursor = (cursor: string | undefined) =>
  cursor
    ? executionCursorSchema.parse(parseJson(Buffer.from(cursor, 'base64url').toString('utf8')))
    : null;

const encodeCursor = (last: { created_at: string; id: string }) =>
  Buffer.from(JSON.stringify({ created_at: last.created_at, id: last.id })).toString('base64url');

const readPage = async (
  client: Transaction,
  org: string,
  query: z.infer<typeof executionListQuerySchema>,
) => {
  const evaluation = query.evaluation_id;
  const cursor = decodeCursor(query.cursor);
  return (
    await client.execute(sql`SELECT id,evaluation_id,
      to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
     FROM malm.executions
     WHERE org_id=${org}${evaluation ? sql` AND evaluation_id=${evaluation}` : sql``}
       AND (${cursor?.created_at ?? null}::timestamptz IS NULL OR (created_at,id)<(${cursor?.created_at ?? null}::timestamptz,${cursor?.id ?? null}::uuid))
     ORDER BY created_at DESC,id DESC LIMIT ${query.limit + 1}`)
  ).rows;
};

export const listExecutions = async (
  client: Transaction,
  org: string,
  query: z.infer<typeof executionListQuerySchema>,
) => {
  if (query.evaluation_id) {
    await requireEvaluation(client, org, query.evaluation_id);
  }
  const rows = await readPage(client, org, query);
  const items = [];
  for (const row of rows.slice(0, query.limit)) {
    const item = await listItem(client, org, row);
    if (item) {
      items.push(item);
    }
  }
  const last = items.at(-1);
  return { items, next_cursor: rows.length > query.limit && last ? encodeCursor(last) : null };
};
