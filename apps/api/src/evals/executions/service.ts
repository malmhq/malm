import { definitionRowSchema } from './records.schema.ts';
import { evaluations } from '../database/tables/evaluations.ts';
import { and, eq, sql } from 'drizzle-orm';

import { ApiError } from '@malm/contracts';
import {
  createTaskEnforcement,
  preparationTimeoutSeconds,
  sealTrialSelection,
  trialSelectionBatch,
  type executionSelectionSchema,
  type ExecutionBlocker,
} from '@malm/eval-contracts';
import { profileChecks, executionResourcesFor, executionCredentialReadiness } from './admission.ts';
import { setupFix } from './credentials.ts';
import type { ServedModels } from '../facts/live-prices.ts';
import { applyExecutionBuild, readBuildUpload } from './execution-build.ts';
import type { executionParamsSchema } from './records.schema.ts';

import type { Actor, Organization, SandboxProvider } from '@malm/contracts';
import type { Transaction } from '../../database/connection.ts';
import type { z } from 'zod';
import { cancelExecutionAnalyses } from '../analysis/admission.ts';
import { readExecutionStatus } from './history/execution-status.ts';
import { readLiveCells } from './history/trials.ts';
import { executionRowProjection, parseExecutionRow, readExecutionRow } from './records.ts';

export const cancelExecution = async (
  client: Transaction,
  org: Organization,
  context: { actor: Actor; params: z.infer<typeof executionParamsSchema> },
) => {
  const { actor, params } = context;

  const result = await client.execute(
    sql`SELECT ${executionRowProjection},r.id AS current_request_id,
      (EXISTS(SELECT 1 FROM malm.attempts held
        WHERE held.org_id=e.org_id AND held.execution_id=e.id
          AND held.controller_id IS NOT NULL AND held.released_at IS NULL)
       OR (e.status<>'queued' AND jsonb_typeof(e.selection->'manifest') = 'object' AND s.action IS NULL)
       OR (s.action IS NOT NULL
         AND NOT (s.action->>'phase'='report' AND s.action->>'state'='finished'))) AS held
      FROM malm.executions e
      JOIN malm.execution_requests r ON r.org_id=e.org_id AND r.id=e.current_request_id
      LEFT JOIN malm.execution_states s ON s.org_id=e.org_id AND s.execution_id=e.id
      WHERE e.org_id=${org.id}::uuid AND e.evaluation_id=${params.evaluationId}::uuid
        AND e.id=${params.executionId}::uuid
      FOR UPDATE OF e`,
  );
  const row = result.rows[0];
  if (!row) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Execution not found.' });
  }
  const current = parseExecutionRow(row);
  // Analysis runs after the execution completes, so a finished execution still has one to stop.
  const analysisCancelField =
    (await cancelExecutionAnalyses(client, org.id, current.id)).length > 0
      ? { analysis_cancel_requested: true }
      : {};
  if (['completed', 'failed', 'cancelled'].includes(current.status)) {
    return { ...current, ...analysisCancelField };
  }
  await client.execute(
    sql`UPDATE malm.attempts SET status='cancelled',released_at=clock_timestamp(),
      updated_at=clock_timestamp()
      WHERE org_id=${org.id}::uuid AND execution_id=${current.id}::uuid
        AND request_id=${row['current_request_id']}::uuid
        AND controller_id IS NULL AND released_at IS NULL AND status='queued'`,
  );
  await client.execute(
    sql`UPDATE malm.executions SET
      status=CASE WHEN ${row['held']} THEN 'stopping' ELSE 'cancelled' END,
      cancel_requested_at=COALESCE(cancel_requested_at,clock_timestamp()),
      cancel_requested_by_kind=COALESCE(cancel_requested_by_kind,${actor.kind}),
      cancel_requested_by_id=COALESCE(cancel_requested_by_id,${actor.id}),
      updated_at=clock_timestamp()
      WHERE org_id=${org.id}::uuid AND id=${current.id}::uuid`,
  );
  const updated = await readExecutionRow(client, {
    org_id: org.id,
    evaluation_id: params.evaluationId,
    execution_id: params.executionId,
  });
  if (!updated) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Execution not found.' });
  }
  return { ...updated, ...analysisCancelField };
};

export const readExecution = async (
  client: Transaction,
  org: Organization,
  context: { params: z.infer<typeof executionParamsSchema> },
) => {
  const { params } = context;

  const execution = await readExecutionRow(client, {
    org_id: org.id,
    evaluation_id: params.evaluationId,
    execution_id: params.executionId,
  });
  if (!execution) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Execution not found.' });
  }
  const status = await readExecutionStatus(client, {
    org: org.id,
    evaluation: params.evaluationId,
    execution,
  });
  return {
    ...execution,
    ...status,
    ...(status.stage === 'done'
      ? {}
      : {
          live: {
            elapsed_ms: Math.max(0, Date.now() - Date.parse(execution.created_at)),
            ...(await readLiveCells(client, {
              org_id: org.id,
              evaluation_id: params.evaluationId,
              execution_id: params.executionId,
            })),
          },
        }),
  };
};

const readEvaluationDefinition = async (
  client: Transaction,
  org: Organization,
  evaluationId: string,
) => {
  const result = await client
    .select({
      config: evaluations.config,
      revision: evaluations.revision,
      input_manifest: evaluations.inputs,
    })
    .from(evaluations)
    .where(and(eq(evaluations.org_id, org.id), eq(evaluations.id, evaluationId)));
  if (!result.length) {
    throw new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Evaluation not found.' });
  }
  return definitionRowSchema.parse(result[0]);
};

const sealPreviewSelection = (
  config: Parameters<typeof sealTrialSelection>[0],
  trials: Parameters<typeof sealTrialSelection>[1],
) => {
  try {
    return sealTrialSelection(config, trials);
  } catch {
    throw new ApiError({
      status: 400,
      code: 'EXECUTION_SELECTION_INVALID',
      message: 'Select unique trials from the saved evaluation within its metadata allowance.',
    });
  }
};

/** Runs one admission check; an ApiError becomes a preview blocker instead of failing the preview. */
const recordApiErrorBlocker = <T>(blockers: ExecutionBlocker[], check: () => T): T | null => {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof ApiError)) {
      throw error;
    }
    blockers.push({ code: error.code, message: error.message, hint: error.hint, fix: setupFix });
    return null;
  }
};

export const previewExecution = async (
  client: Transaction,
  org: Organization,
  context: {
    body: z.infer<typeof executionSelectionSchema>;
    evaluationId: string;
    refusedSandboxProviders: readonly SandboxProvider[];
    served?: ServedModels;
  },
) => {
  const { body, evaluationId, refusedSandboxProviders, served } = context;

  const saved = await readEvaluationDefinition(client, org, evaluationId);
  const blockers: ExecutionBlocker[] = [];
  const uploaded = await readBuildUpload(client, { orgId: org.id, evaluationId }, body.build);
  const config =
    recordApiErrorBlocker(blockers, () =>
      applyExecutionBuild(saved.config, body.build, uploaded),
    ) ?? saved.config;
  const row = { ...saved, config };
  const selection = sealPreviewSelection(row.config, body.trials);
  const trials = trialSelectionBatch('preview', row.config, {
    manifest: selection,
    offset: 0,
    limit: 64,
  }).map(({ trial_id, scenario_id, coding_agent_index, repetition, attempt }) => ({
    trial_id,
    scenario_id,
    coding_agent_index,
    repetition,
    attempt,
  }));
  const trialCount = selection.count;
  for (const check of profileChecks) {
    recordApiErrorBlocker(blockers, () => {
      check(row.config);
    });
  }
  const inputsReady = row.input_manifest?.revision === row.revision;
  if (!inputsReady) {
    blockers.push({
      code: 'EVALUATION_INPUTS_STALE',
      message: 'Seal inputs for the current revision with eval setup.',
      hint: 'Run malm eval setup to seal the current inputs, then preview again.',
      fix: setupFix,
    });
  }
  const readiness = await executionCredentialReadiness(client, row.config, {
    sandbox: { orgId: org.id, refused: refusedSandboxProviders },
    ...(served ? { served } : {}),
  });
  const { credentials } = readiness;
  blockers.push(...readiness.blockers);
  const resources = executionResourcesFor(row.config, trialCount);
  const taskEnforcement = recordApiErrorBlocker(blockers, () =>
    createTaskEnforcement({ ...resources, concurrency: 1 }),
  );
  return {
    revision: row.revision,
    trials,
    inputs_ready: inputsReady,
    requested_concurrency: row.config.settings.concurrency,
    resources,
    trial_count: trialCount,
    selection_manifest: selection,
    effective_concurrency: resources.concurrency,
    task_enforcement: taskEnforcement,
    preparation_timeout_seconds: preparationTimeoutSeconds,
    blockers,
    models_not_checked: readiness.modelsNotChecked,
    credentials,
    model_access: 'not_checked' as const,
    provider_balance: 'not_checked' as const,
    capacity_reserved: false as const,
  };
};
