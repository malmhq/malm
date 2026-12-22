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
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Evaluation not found.' });
  }
};

/** The execution row and its status object, built the same way for every list. */
export const readListedStatus = async (
  client: Transaction,
  org: string,
  scope: { evaluation_id: string; id: string },
) => {
  const execution = await readExecutionRow(client, {
    org_id: org,
    evaluation_id: scope.evaluation_id,
    execution_id: scope.id,
  });
  if (!execution) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Execution not found.' });
  }
  const status = await readExecutionStatus(client, {
    org,
    evaluation: scope.evaluation_id,
    execution,
  });
  return { execution, ...status };
};

/** One brief row: the status object's stage and verdict come from the same builder as a full read. */
const listItem = async (client: Transaction, org: string, row: unknown) => {
  const { id, evaluation_id, created_at } = executionKeySchema.parse(row);
  const { execution, stage, verdict, status_detail } = await readListedStatus(client, org, {
    evaluation_id,
    id,
  });
  const { trials, verdicts, timings, total } = status_detail;
  const { started_at, released_at } = timings;
  const source = execution.config_snapshot.source;
  return executionListItemSchema.parse({
    id,
    evaluation_id,
    status: execution.status,
    visibility: execution.visibility,
    stage,
    verdict,
    created_at,
    evaluation_name: execution.config_snapshot.name,
    evaluation_version: source && 'version' in source ? source.version : null,
    agents: execution.config_snapshot.agents.trials.map(({ kind, model }) => ({ kind, model })),
    trials_total: total,
    trials_done: trials.completed + trials.failed + trials.cancelled + trials.unknown,
    trials_passed: verdict === null ? null : verdicts.passed,
    duration_ms:
      started_at && released_at ? Date.parse(released_at) - Date.parse(started_at) : null,
  });
};

const decodeCursor = (cursor: string | undefined) =>
  cursor
    ? executionCursorSchema.parse(parseJson(Buffer.from(cursor, 'base64url').toString('utf8')))
    : null;

const encodeCursor = (last: { created_at: string; id: string }) =>
  Buffer.from(JSON.stringify({ created_at: last.created_at, id: last.id })).toString('base64url');

const filters = (query: z.infer<typeof executionListQuerySchema>) => {
  const { status, agent, scenario, created_after, created_before } = query;
  return sql`${status ? sql` AND e.status=${status}` : sql``}
       ${agent ? sql` AND e.config->'agents'->'trials' @> jsonb_build_array(jsonb_build_object('kind',${agent}::text))` : sql``}
       ${scenario ? sql` AND e.config->'scenarios' @> jsonb_build_array(jsonb_build_object('id',${scenario}::text))` : sql``}
       ${created_after ? sql` AND e.created_at>=${created_after}::timestamptz` : sql``}
       ${created_before ? sql` AND e.created_at<${created_before}::timestamptz` : sql``}`;
};

const readPage = async (
  client: Transaction,
  org: string,
  query: z.infer<typeof executionListQuerySchema>,
) => {
  const evaluation = query.evaluation_id;
  const cursor = decodeCursor(query.cursor);
  return (
    await client.execute(sql`SELECT e.id,e.evaluation_id,
      to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at
     FROM malm.executions e
     JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id
     WHERE e.org_id=${org}${evaluation ? sql` AND e.evaluation_id=${evaluation}` : sql``}
       ${filters(query)}
       AND (${cursor?.created_at ?? null}::timestamptz IS NULL OR (e.created_at,e.id)<(${cursor?.created_at ?? null}::timestamptz,${cursor?.id ?? null}::uuid))
     ORDER BY e.created_at DESC,e.id DESC LIMIT ${query.limit + 1}`)
  ).rows;
};

export const listExecutions = async (
  client: Transaction,
  org: string,
  query: z.infer<typeof executionListQuerySchema>,
) => {
  // Contract only so far: refuse the filter rather than answer with unfiltered runs.
  if (query.passRate) {
    throw new ApiError({
      status: 400,
      code: 'INVALID_REQUEST',
      message: 'The passRate filter is not available yet. Remove it and list again.',
    });
  }
  if (query.evaluation_id) {
    await requireEvaluation(client, org, query.evaluation_id);
  }
  const rows = await readPage(client, org, query);
  const items = [];
  for (const row of rows.slice(0, query.limit)) {
    items.push(await listItem(client, org, row));
  }
  const last = items.at(-1);
  return { items, next_cursor: rows.length > query.limit && last ? encodeCursor(last) : null };
};
