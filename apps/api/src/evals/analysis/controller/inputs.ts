import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { link, mkdir, open, readFile, unlink } from 'node:fs/promises';
import { and, eq, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { ApiError, sha256 } from '@malm/contracts';
import type { ObjectStore } from '@malm/object-storage';
import type { Database } from '../../../database/connection.ts';
import {
  analysisPreparationSchema,
  analysisSourceIdentity,
  analysisTrialsSchema,
} from '@malm/eval-contracts';
import { errorCode } from '@malm/os-compat';
import { executionRequests } from '../../database/tables/execution-requests.ts';
import { executionStates } from '../../database/tables/execution-states.ts';
import { executions } from '../../database/tables/executions.ts';
import type { analysisRowSchema } from '../analysis.schema.ts';
import { analysisSourceQueryRowSchema } from '../analysis.schema.ts';
import { analysisPreparationSource, analysisSourceCurrent } from '../source.ts';
import { analysisControllerScope, grantAnalysisTransfer } from '../controller.ts';
import { selectAnalysisInventory } from '../selection.ts';
import { chargeOnce, stageCapturedFiles } from '../../executions/controller/capture/transfers.ts';
import { reclaimTreeFromRuntime } from '../../executions/controller/runtime-directory.ts';

type Row = z.infer<typeof analysisRowSchema>;

const assertSourceCurrent = async (pool: Database, row: Row) => {
  const [found] = await pool.transaction(async (client) => {
    // Forced tenant policies need the row's organization on this transaction.
    await client.execute(sql`SELECT set_config('malm.org_id', ${row.org_id}, true)`);
    return client
      .select({
        config_snapshot: executions.config,
        result_head: executionStates.result_head,
        work_request: executionRequests.request,
      })
      .from(executions)
      .innerJoin(
        executionRequests,
        and(
          eq(executionRequests.org_id, executions.org_id),
          eq(executionRequests.id, executions.current_request_id),
        ),
      )
      .leftJoin(
        executionStates,
        and(
          eq(executionStates.org_id, executions.org_id),
          eq(executionStates.execution_id, executions.id),
        ),
      )
      .where(
        and(
          eq(executions.org_id, row.org_id),
          eq(executions.evaluation_id, row.evaluation_id),
          eq(executions.id, row.execution_id),
        ),
      );
  });
  const current = analysisSourceQueryRowSchema.parse(found);
  if (!analysisSourceCurrent(row.source, current)) {
    throw new ApiError({
      status: 409,
      code: 'ANALYSIS_SOURCE_STALE',
      message:
        'kind' in row.source
          ? 'The ready source request changed. No model work was started.'
          : 'The selected finalized result is no longer current. No model work was started.',
    });
  }
};

/**
 * Write the per-trial metadata where the credential-free child reads it, like the staged
 * files: readable by the runtime group, never writable. A rerun accepts identical bytes
 * and rejects a different selection, as a controller fact does.
 */
const stageTrialsFile = async (directory: string, value: object) => {
  const body = Buffer.from(JSON.stringify(value) + '\n');
  const target = join(directory, 'trials.json');
  const pending = `${target}.${randomUUID()}.pending`;
  const output = await open(
    pending,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    0o440,
  );
  try {
    await output.writeFile(body);
    await output.chown(0, 2000);
    await output.sync();
    await link(pending, target).catch(async (error: unknown) => {
      if (errorCode(error) !== 'EEXIST' || !body.equals(await readFile(target))) {
        throw errorCode(error) === 'EEXIST'
          ? new Error('Analysis trial metadata conflicts with its original staged value.')
          : error;
      }
    });
  } finally {
    await output.close();
    await unlink(pending);
  }
  return sha256(body);
};

export const stageAnalysisInputs = async (request: {
  pool: Database;
  store: ObjectStore;
  bucket: string;
  row: Row;
  directory: string;
  signal: AbortSignal;
}) => {
  const { pool, store, bucket, row, directory, signal } = request;
  if (!row.controller_id) {
    throw new ApiError({
      status: 409,
      code: 'ANALYSIS_SELECTION_INVALID',
      message: 'Analysis requires its durable controller owner.',
    });
  }
  await assertSourceCurrent(pool, row);
  const identity = analysisSourceIdentity(row.source);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // A crashed attempt may have handed the analysis directory to the runtime; the
  // controller stages inside it, so take it back first and seal it at the end.
  await reclaimTreeFromRuntime(directory);
  const scope = analysisControllerScope(row, row.controller_id);
  const grant = (bytes: number, operations: number) =>
    grantAnalysisTransfer(pool, scope, { bytes, operations });
  const selection = await selectAnalysisInventory(row.source, { store, bucket, signal, grant });
  const files = selection.trials.flatMap((trial) => trial.files);
  const charged = await chargeOnce(grant, files);
  const trials: z.infer<typeof analysisTrialsSchema>['trials'] = [];
  for (const [index, selected] of selection.trials.entries()) {
    const target = 'source-' + String(index);
    await stageCapturedFiles({
      store,
      bucket,
      transfer: { prefix: selected.prefix, staging: row.id, grant: charged },
      directory: join(directory, target),
      files: selected.files,
      signal,
    });
    trials.push({
      directory: target,
      entry: selected.entry,
      source: selected.source,
      baseline: selected.baseline,
    });
  }
  const trialsSha256 = await stageTrialsFile(
    directory,
    analysisTrialsSchema.parse({
      trials,
      unavailable: selection.unavailable,
      inventory: selection.inventory,
    }),
  );
  // All controller writes are done; the caller decides whether the child runs on
  // this host, where it must own the tree.
  return analysisPreparationSchema.parse({
    protocol: 'analysis_prepare_v1',
    directory,
    analysis_id: row.id,
    source_sha256: identity.sha256,
    settings_sha256: row.settings_sha256,
    reviewer_index: row.reviewer_index,
    reviewer: row.reviewer_agent,
    source: analysisPreparationSource(row.source),
    config: row.source.config,
    trials_sha256: trialsSha256,
  });
};
