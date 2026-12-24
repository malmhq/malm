import { sql } from 'drizzle-orm';
import type { Transaction } from '../../../database/connection.ts';
import type { z } from 'zod';
import {
  executionAttemptStatusRowSchema,
  executionReviewStatusRowSchema,
  executionStatusMetadataRowSchema,
  unmaterializedDispositionSchema,
  type statusDetailExecutionSchema,
} from './status.schema.ts';
import { selection, unmaterializedDisposition } from './trials.ts';
import { latestSavedGrade, trialVerdictSql } from './verdicts.ts';
import { buildStatusDetail } from './status.ts';

type Execution = z.infer<typeof statusDetailExecutionSchema>;
type StatusScope = { org: string; evaluation: string; execution: Execution };

const readAttemptRows = async (client: Transaction, scope: StatusScope) => {
  const { org, evaluation, execution } = scope;
  return (
    await client.execute(sql`SELECT
      e.org_id,e.id AS execution_id,s.trial_id,s.attempt,
      COALESCE(a.request_id,e.current_request_id) AS request_id,
      a.controller_id,
      COALESCE(a.status,'queued') AS status,
      to_char(a.claimed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS claimed_at,
      to_char(a.started_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS start_granted_at,
      to_char(a.released_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS released_at,
      COALESCE(a.may_have_started,false) AS task_may_have_started,
      a.sandbox,a.failure AS safe_failure,
      to_char(a.checkpoint_applied_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS capture_checkpoint_applied_at,
      a.checkpoint->>'sha256' AS checkpoint_sha256,
      a.capture->>'state' AS capture_state,
      a.capture->>'sha256' AS capture_sha256,
      a.capture->'release_proof' AS release_proof,
      a.capture->>'release_receipt_pending' AS release_receipt_pending,
      a.capture->'outcome' AS capture_outcome,
      g.outcome AS saved_outcome,
      ${trialVerdictSql} AS verdict,
      ${unmaterializedDisposition} AS unmaterialized_disposition
      ${selection(
        { org_id: org, evaluation_id: evaluation, execution_id: execution.id },
        { join: latestSavedGrade(execution.work_request.action_revision) },
      )}`)
  ).rows;
};

const readReviews = async (client: Transaction, scope: StatusScope) => {
  const { org, execution } = scope;
  return (
    await client.execute(sql`SELECT
      t.trial_id,t.attempt AS attempt,t.request_id,t.state,
      -- A saved grade or render is not a review; a run's own automatic grade is.
      (t.kind='review' OR r.kind IN ('submit','rerun')) AS is_review,
      t.automatic_action->>'state' AS action_state,
      COALESCE((t.outcome->>'review_errored')::boolean,false) AS review_errored,
      t.checkpoint->>'sha256' AS checkpoint_sha256,
      to_char(claimed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS claimed_at,
      to_char(launch_granted_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS launch_granted_at,
      to_char(committed_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS grade_committed_at
      FROM malm.trial_actions t
      JOIN malm.execution_requests r ON r.org_id=t.org_id AND r.id=t.request_id
      WHERE t.org_id=${org} AND t.execution_id=${execution.id}
      ORDER BY (r.request->>'action_revision')::integer`)
  ).rows.map((row) => executionReviewStatusRowSchema.parse(row));
};

// The controller writes the first execution_states row when it observes work.
// Before that the execution is queued with nothing yet reported.
const noStatusMetadata = {
  result_head: null,
  checkpoint: null,
  preparation_failure: null,
  execution_failure: null,
};

const readStatusMetadata = async (client: Transaction, scope: StatusScope) => {
  const { org, evaluation, execution } = scope;
  const metadataRow = (
    await client.execute(sql`SELECT
      s.result_head,s.checkpoint,
      CASE WHEN s.action->>'failure'='preparation_failed' THEN s.action->'failure_cause' END AS preparation_failure,
      CASE WHEN s.action->>'failure'='release_replaced'
        OR (s.action->>'failure' IN ('saved_failed','report_evidence_unavailable') AND s.action->'scope'->>'request_id'=e.current_request_id::text)
        THEN s.action->'failure_cause' END AS execution_failure
      FROM malm.execution_states s
      JOIN malm.executions e ON e.org_id=s.org_id AND e.id=s.execution_id
      WHERE s.org_id=${org} AND e.evaluation_id=${evaluation} AND s.execution_id=${execution.id}`)
  ).rows[0];
  return metadataRow ? executionStatusMetadataRowSchema.parse(metadataRow) : noStatusMetadata;
};

export const readStatusDetail = async (client: Transaction, scope: StatusScope) => {
  const [attemptRows, reviews, metadata] = await Promise.all([
    readAttemptRows(client, scope),
    readReviews(client, scope),
    readStatusMetadata(client, scope),
  ]);
  const attempts = attemptRows
    .filter((row) => row['trial_id'] !== null)
    .map((row) => executionAttemptStatusRowSchema.parse(row));
  const unmaterialized = unmaterializedDispositionSchema.parse(
    attemptRows[0]?.['unmaterialized_disposition'] ?? null,
  );
  return buildStatusDetail({
    execution: scope.execution,
    attempts,
    reviews,
    unmaterialized,
    preparation_failure: metadata.preparation_failure,
    execution_failure: metadata.execution_failure,
    report: {
      head: metadata.result_head ?? null,
      checkpoint: metadata.checkpoint ?? null,
    },
  });
};
