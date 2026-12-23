import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { ApiError, InvariantError } from '@malm/contracts';
import { executionTrendSchema } from '@malm/eval-contracts';
import type { Transaction } from '../../../database/connection.ts';
import { trendExecutionRowSchema, trendTrialRowSchema } from './trend.schema.ts';
import { settled } from './execution-status.ts';
import { latestSavedGrade, trialVerdictSql } from './verdicts.ts';

type ExecutionRow = Extract<z.infer<typeof trendExecutionRowSchema>, { id: string }>;
type Trial = z.infer<typeof trendTrialRowSchema>;
type Count = { passed: number; failed: number; total: number };

const add = (count: Count, verdict: string | null) => {
  count.total += 1;
  count.passed += verdict === 'passed' ? 1 : 0;
  count.failed += verdict === 'failed' ? 1 : 0;
};

/** Groups trial rows into runs and series. `runs` are oldest first. */
const buildTrend = (runs: ExecutionRow[], trials: Trial[]) => {
  const byExecution = Map.groupBy(trials, (trial) => trial.execution_id);
  const series = new Map<
    string,
    { scenario_id: string; kind: string; model: string; points: Map<string, Count> }
  >();
  const executions = runs.map((run) => {
    const totals = { passed: 0, failed: 0, total: 0 };
    for (const trial of byExecution.get(run.id) ?? []) {
      const scenario_id = run.scenario_ids[trial.scenario_index];
      const agent = run.agents[trial.agent_index];
      if (scenario_id === undefined || !agent) {
        throw new InvariantError('A trial is outside its execution configuration.');
      }
      const { kind, model } = agent;
      const key = JSON.stringify([scenario_id, kind, model]);
      const own = series.get(key) ?? { scenario_id, kind, model, points: new Map<string, Count>() };
      series.set(key, own);
      const point = own.points.get(run.id) ?? { passed: 0, failed: 0, total: 0 };
      own.points.set(run.id, point);
      add(point, trial.verdict);
      add(totals, trial.verdict);
    }
    return {
      id: run.id,
      created_at: run.created_at,
      product_version: run.product_version,
      evaluation_revision: run.evaluation_revision,
      trials_passed: totals.passed,
      trials_failed: totals.failed,
      trials_total: totals.total,
    };
  });
  return executionTrendSchema.parse({
    executions,
    series: [...series.values()].map(({ points, ...own }) => ({
      ...own,
      points: [...points].map(([execution_id, count]) => ({ execution_id, ...count })),
    })),
  });
};

/**
 * The latest runs of one evaluation whose trials and first grading have ended, oldest first.
 * A first grading ends when the status settles. A saved grade, review or render is only admitted
 * after that, so such a run stays listed while its request is unsettled.
 */
const readExecutions = async (
  client: Transaction,
  scope: { org: string; evaluation: string; limit: number },
) => {
  const { rows } = await client.execute(sql`SELECT x.*
    FROM malm.evaluations v
    LEFT JOIN LATERAL (
      SELECT e.id,
        to_char(e.created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at,
        e.config->'source'->>'version' AS product_version,
        (e.inputs->>'revision')::integer AS evaluation_revision,
        jsonb_path_query_array(e.config,'$.scenarios[*].id') AS scenario_ids,
        e.config->'agents'->'trials' AS agents,
        (r.request->>'action_revision')::integer AS action_revision
      FROM malm.executions e
      JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id
      WHERE e.org_id=v.org_id AND e.evaluation_id=v.id AND e.is_materialized
        AND (e.status IN ${[...settled]} OR r.kind IN ('grade','review','render'))
        AND NOT EXISTS(SELECT 1 FROM malm.attempts a
          WHERE a.org_id=e.org_id AND a.execution_id=e.id
            AND a.status NOT IN ('completed','failed','cancelled','unknown'))
      ORDER BY e.created_at DESC,e.id DESC LIMIT ${scope.limit}
    ) x ON true
    WHERE v.org_id=${scope.org} AND v.id=${scope.evaluation}
    ORDER BY x.created_at,x.id`);
  if (!rows.length) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Evaluation not found.' });
  }
  return rows
    .map((row) => trendExecutionRowSchema.parse(row))
    .filter((row): row is ExecutionRow => row.id !== null);
};

/** The latest attempt of every trial of the runs, with its latest verdict, in one query. */
const readTrials = async (client: Transaction, org: string, runs: ExecutionRow[]) => {
  if (!runs.length) {
    return [];
  }
  const picked = JSON.stringify(runs.map(({ id, action_revision }) => ({ id, action_revision })));
  const { rows } = await client.execute(sql`SELECT a.execution_id,a.scenario_index,a.agent_index,
      ${trialVerdictSql} AS verdict
    FROM (SELECT DISTINCT ON (execution_id,trial_id) * FROM malm.attempts
      WHERE org_id=${org} AND execution_id IN ${runs.map((run) => run.id)}
      ORDER BY execution_id,trial_id,attempt DESC) a
    JOIN jsonb_to_recordset(${picked}::jsonb) AS p(id uuid,action_revision integer) ON p.id=a.execution_id
    ${latestSavedGrade(sql`p.action_revision`)}
    ORDER BY a.scenario_index,a.agent_index`);
  return rows.map((row) => trendTrialRowSchema.parse(row));
};

export const readTrend = async (
  client: Transaction,
  scope: { org: string; evaluation: string; limit: number },
) => {
  const runs = await readExecutions(client, scope);
  return buildTrend(runs, await readTrials(client, scope.org, runs));
};
