import { evaluations } from '../../database/tables/evaluations.ts';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../../../database/connection.ts';
import type { z } from 'zod';
import { parseJson, ApiError } from '@malm/contracts';
import { executionListItemSchema, executionCursorSchema, median } from '@malm/eval-contracts';
import type { executionListQuerySchema } from '@malm/eval-contracts';
import { readExecutionRow } from '../records.ts';
import { readExecutionStatus, settled } from './execution-status.ts';
import { trialDurationRowSchema } from './trials.schema.ts';
import { latestSavedGrade, trialVerdictSql } from './verdicts.ts';

const executionKeySchema = executionListItemSchema.pick({
  id: true,
  evaluation_id: true,
  created_at: true,
  commit: true,
  branch: true,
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

/** The latest attempt of each trial of one execution, as `a`. */
const latestAttempts = (org: SQL, execution: SQL) =>
  sql`(SELECT DISTINCT ON (trial_id) * FROM malm.attempts
    WHERE org_id=${org} AND execution_id=${execution} ORDER BY trial_id,attempt DESC) a`;

/** Median of the trial durations saved with each trial's facts; null when none is known. */
export const readP50Duration = async (client: Transaction, org: string, execution: string) => {
  const { rows } = await client.execute(sql`SELECT (a.facts->>'duration_ms')::float8 AS duration_ms
      FROM ${latestAttempts(sql`${org}`, sql`${execution}`)}`);
  return median(rows.map((row) => trialDurationRowSchema.parse(row).duration_ms));
};

/** One brief row: the status object's stage and verdict come from the same builder as a full read. */
const listItem = async (client: Transaction, org: string, row: unknown) => {
  const { id, evaluation_id, created_at, commit, branch } = executionKeySchema.parse(row);
  const [{ execution, stage, verdict, mark, status_detail }, p50] = await Promise.all([
    readListedStatus(client, org, { evaluation_id, id }),
    readP50Duration(client, org, id),
  ]);
  const { trials, verdicts, total } = status_detail;
  const source = execution.config_snapshot.source;
  return executionListItemSchema.parse({
    id,
    evaluation_id,
    status: execution.status,
    visibility: execution.visibility,
    stage,
    verdict,
    mark,
    created_at,
    evaluation_name: execution.config_snapshot.name,
    product_version: source && 'version' in source ? source.version : null,
    commit,
    branch,
    agents: execution.config_snapshot.agents.trials.map(({ harness, model, host }) => ({
      harness,
      model,
      host,
    })),
    trials_total: total,
    trials_done: trials.completed + trials.failed + trials.cancelled + trials.unknown,
    trials_passed: verdict === null ? null : verdicts.passed,
    p50_duration_ms: p50,
  });
};

const decodeCursor = (cursor: string | undefined) =>
  cursor
    ? executionCursorSchema.parse(parseJson(Buffer.from(cursor, 'base64url').toString('utf8')))
    : null;

const encodeCursor = (last: { created_at: string; id: string }) =>
  Buffer.from(JSON.stringify({ created_at: last.created_at, id: last.id })).toString('base64url');

/**
 * Passed out of all selected trials, compared in SQL so the filter applies before the page limit.
 * An execution that has not settled has no final verdict and never matches.
 */
const passRateFilter = (passRate: string) => {
  // The query schema already limits the value to an operator and a number.
  const [, operator = '', rate = ''] = /^([<>]=?)(.+)$/u.exec(passRate) ?? [];
  return sql` AND e.status IN ${[...settled]} AND (
    SELECT count(*) FILTER (WHERE ${trialVerdictSql}='passed')::numeric / NULLIF(GREATEST(
      COALESCE((e.selection->'manifest'->>'count')::bigint,jsonb_array_length(e.selection->'trials')),
      count(*)),0)
    FROM ${latestAttempts(sql`e.org_id`, sql`e.id`)}
    ${latestSavedGrade(sql`(r.request->>'action_revision')::integer`)}
  )${sql.raw(operator)}${rate}::numeric`;
};

const filters = (query: z.infer<typeof executionListQuerySchema>) => {
  const { status, agent, scenario, passRate, created_after, created_before } = query;
  return sql`${passRate ? passRateFilter(passRate) : sql``}${status ? sql` AND e.status=${status}` : sql``}
       ${agent ? sql` AND e.config->'agents'->'trials' @> jsonb_build_array(jsonb_build_object('harness',${agent}::text))` : sql``}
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
    await client.execute(sql`SELECT e.id,e.evaluation_id,e.git->>'commit' AS commit,e.git->>'branch' AS branch,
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
  if (query.evaluation_id) {
    await requireEvaluation(client, org, query.evaluation_id);
  }
  const rows = await readPage(client, org, query);
  const items = await Promise.all(
    rows.slice(0, query.limit).map((row) => listItem(client, org, row)),
  );
  const last = items.at(-1);
  return { items, next_cursor: rows.length > query.limit && last ? encodeCursor(last) : null };
};
