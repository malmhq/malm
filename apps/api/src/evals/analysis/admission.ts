import { and, eq, sql, type SQL } from 'drizzle-orm';
import type { Transaction } from '../../database/connection.ts';
import { ApiError, canonicalJson, toJsonValue } from '@malm/contracts';
import {
  analystSettings,
  analysisPreviewSchema,
  analysisRequestSchema,
  analysisSourceIdentity,
  analysisStatusSchema,
  evalAnalystAgent,
} from '@malm/eval-contracts';
import type { EvalAgent, hostedEvalConfigSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import { analysisSourceCurrent } from './source.ts';
import { analyses } from '../database/tables/analyses.ts';
import {
  analysisRowSchema,
  analysisSourceCheckpointSchema,
  analysisStatusRowSchema,
  analysisSourceQueryRowSchema,
  type AnalysisFinalizedSource,
  analysisEndMessage,
} from './analysis.schema.ts';

const analysisNotChecked = [
  'Live model/provider access',
  'Reviewer image/capacity',
  'Actual retained file readability',
] as const;

/** The analyst block when eval.json names one, else the chosen agent itself, on its own credential. */
const analystAgent = (
  config: Pick<z.infer<typeof hostedEvalConfigSchema>, 'agents'>,
  reviewerIndex: number,
) => {
  const agent = config.agents.trials[reviewerIndex];
  if (!agent) {
    throw new ApiError({
      status: 400,
      code: 'ANALYSIS_REVIEWER_INVALID',
      message: 'Choose an agent from the saved execution.',
    });
  }
  return evalAnalystAgent(config, agent);
};

const previewReviewer = (reviewer: EvalAgent) => {
  const settings = analystSettings(reviewer, reviewer.harness === 'codex' ? 'high' : null);
  return {
    settings_sha256: settings.sha256,
    reviewer: { coding_agent: reviewer.harness, model: reviewer.model, host: reviewer.host },
  };
};

export const previewAnalysis = (source: AnalysisFinalizedSource, reviewerIndex: number) => {
  const reviewer = previewReviewer(analystAgent(source.config, reviewerIndex));
  return analysisPreviewSchema.parse({
    evaluation_id: source.manifest.evaluation_id,
    execution_id: source.manifest.execution_id,
    source_request_id: source.manifest.request_id,
    baseline_sha256: source.checkpoint.sha256,
    settings_sha256: reviewer.settings_sha256,
    reviewer_index: reviewerIndex,
    reviewer: reviewer.reviewer,
    trial_count: source.manifest.result_entries,
    not_checked: [...analysisNotChecked],
  });
};

const analysisSelect = sql`SELECT a.* FROM malm.analyses a
  JOIN malm.executions e ON e.org_id=a.org_id AND e.id=a.execution_id`;

const foundAnalysis = async (client: Transaction, query: SQL) => {
  const found = await client.execute(query);
  if (!found.rows[0]) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Analysis not found.' });
  }
  return analysisRowSchema.parse(found.rows[0]);
};

export const readAnalysis = (client: Transaction, org: string, id: string) =>
  foundAnalysis(client, sql`${analysisSelect} WHERE a.org_id=${org} AND a.id=${id}`);

/** Status and cancel read only their own columns, so an older release's row stays operable. */
export const readAnalysisStatus = async (client: Transaction, org: string, id: string) => {
  const [row] = (await client.execute(sql`${analysisSelect} WHERE a.org_id=${org} AND a.id=${id}`))
    .rows;
  if (!row) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Analysis not found.' });
  }
  return analysisStatusRowSchema.parse(row);
};

export const publicAnalysis = async (
  client: Transaction,
  row: z.infer<typeof analysisStatusRowSchema>,
) => {
  const result =
    await client.execute(sql`SELECT e.config AS config_snapshot,st.result_head,r.request AS work_request
    FROM malm.executions e
    JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id
    LEFT JOIN malm.execution_states st ON st.org_id=e.org_id AND st.execution_id=e.id
    WHERE e.org_id=${row.org_id} AND e.evaluation_id=${row.evaluation_id} AND e.id=${row.execution_id}`);
  const current = analysisSourceQueryRowSchema.parse(result.rows[0]);
  const identity = analysisSourceIdentity(row.source);
  const reviewer = previewReviewer(row.reviewer_agent);
  return analysisStatusSchema.parse({
    id: row.id,
    evaluation_id: row.evaluation_id,
    execution_id: row.execution_id,
    source_request_id: identity.request_id,
    source_sha256: identity.sha256,
    is_source_current: analysisSourceCurrent(row.source, current),
    is_settings_current: row.settings_sha256 === reviewer.settings_sha256,
    settings_sha256: row.settings_sha256 ?? reviewer.settings_sha256,
    reviewer: reviewer.reviewer,
    status: row.status,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
    finished_at: row.finished_at?.toISOString() ?? null,
    cancel_requested_at: row.cancel_requested_at?.toISOString() ?? null,
    released_at: row.released_at?.toISOString() ?? null,
    message: analysisEndMessage(row),
    reused_analysis_id: row.reused_analysis_id,
    output: row.output,
  });
};

/** Statuses of later analyses by the same reviewer for the same execution, newest first. */
export const newerAnalysisStatuses = async (
  client: Transaction,
  row: z.infer<typeof analysisRowSchema>,
) =>
  (
    await client.execute(sql`
      SELECT status FROM malm.analyses a
      WHERE a.org_id=${row.org_id} AND a.execution_id=${row.execution_id}
        AND a.reviewer_index=${row.reviewer_index}
        AND (a.created_at, a.id) > (SELECT created_at, id FROM malm.analyses WHERE org_id=${row.org_id} AND id=${row.id})
      ORDER BY a.created_at DESC, a.id DESC`)
  ).rows.map((entry) => analysisStatusSchema.shape.status.parse(entry['status']));

/**
 * Queue the analysis of a newly committed report, by the first saved agent. A report commit,
 * rerun or regeneration replaces the execution's analysis: older queued or running ones are
 * asked to cancel in the same statement. The report's request ID is the idempotency key, so a
 * retried commit adds nothing. The commit runs in its own transaction, which holds the
 * organization and execution locks. It queues nothing, and never fails the commit, when the
 * report is no analysis source (unsanitized or without trials), the execution was cancelled,
 * or no latest attempt saved evidence.
 */
export const queueAutomaticAnalysis = async (client: Transaction, report: unknown) => {
  const parsed = analysisSourceCheckpointSchema.safeParse(report);
  if (!parsed.success) {
    return;
  }
  const source = parsed.data;
  const preview = previewAnalysis(source, 0);
  const { org_id: org, evaluation_id: evaluation, execution_id: execution } = source.manifest;
  const request = analysisRequestSchema.parse({
    request_id: source.manifest.request_id,
    baseline_sha256: preview.baseline_sha256,
    settings_sha256: preview.settings_sha256,
  });
  const hash = canonicalJson(toJsonValue({ org, evaluation, execution, ...request })).hash;
  await client.execute(sql`WITH queued AS (INSERT INTO malm.analyses(
    org_id,execution_id,request_id,request_sha256,source,reviewer_index,reviewer_agent,replaces_existing,settings_sha256,status)
    SELECT ${org},${execution},${request.request_id},${hash},${toJsonValue(source)}::jsonb,
      ${request.reviewer_index},${JSON.stringify(analystAgent(source.config, 0))}::jsonb,false,${preview.settings_sha256},'queued'
    WHERE NOT EXISTS(SELECT 1 FROM malm.analyses WHERE org_id=${org} AND execution_id=${execution}
        AND request_id=${request.request_id})
      AND EXISTS(SELECT 1 FROM malm.executions WHERE org_id=${org} AND id=${execution}
        AND cancel_requested_at IS NULL AND status<>'cancelled')
      AND EXISTS(SELECT 1 FROM (SELECT DISTINCT ON (scenario_index,agent_index,repetition) checkpoint
        FROM malm.attempts WHERE org_id=${org} AND execution_id=${execution}
        ORDER BY scenario_index,agent_index,repetition,attempt DESC) a
        WHERE a.checkpoint IS NOT NULL)
    RETURNING id)
    UPDATE malm.analyses SET cancel_requested_at=clock_timestamp(),updated_at=clock_timestamp()
    WHERE org_id=${org} AND execution_id=${execution} AND request_id<>${request.request_id}
      AND status IN ('queued','preparing','running') AND cancel_requested_at IS NULL
      AND EXISTS(SELECT 1 FROM queued)`);
};

/** Ask every queued or running analysis of the execution to cancel; a settled one is untouched. */
export const cancelExecutionAnalyses = (client: Transaction, org: string, execution: string) =>
  client
    .update(analyses)
    .set({
      cancel_requested_at: sql`COALESCE(${analyses.cancel_requested_at},clock_timestamp())`,
      updated_at: new Date(),
    })
    .where(
      and(
        eq(analyses.org_id, org),
        eq(analyses.execution_id, execution),
        sql`${analyses.status} IN ('queued','preparing','running')`,
      ),
    )
    .returning({ id: analyses.id });
