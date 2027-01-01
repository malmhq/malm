import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core';
import type { z } from 'zod';
import { canonicalJson, toJsonValue } from '@malm/contracts';
import { analyses } from '../../database/tables/analyses.ts';
import { analysisRowSchema } from '../../analysis/analysis.schema.ts';
import {
  analysisControllerScope,
  analysisReadyCancelledMessage,
} from '../../analysis/controller.ts';
import type { ExecutionControllerConfig } from './config.schema.ts';
import type { Database } from '../../../database/connection.ts';
import { scopeControllerSecrets } from './credential-gates.ts';
import { stopProviderReviews } from './reviewers/provider.ts';
import { requeueAllowed } from './requeue-rows.ts';

type AnalysisRow = z.infer<typeof analysisRowSchema>;

/** Where an analysis keeps its private work files. */
const analysisDirectory = (config: ExecutionControllerConfig, row: AnalysisRow) =>
  join(
    config.CONTROLLER_STATE_DIRECTORY,
    'analyses',
    canonicalJson(toJsonValue(analysisControllerScope(row, row.controller_id ?? ''))).hash.slice(
      0,
      32,
    ),
  );

const now = sql`clock_timestamp()`;

const settledAnalysis = (row: AnalysisRow): PgUpdateSetSource<typeof analyses> => {
  if (row.output) {
    return { released_at: now };
  }
  if (row.cancel_requested_at) {
    return {
      status: 'cancelled',
      message: analysisReadyCancelledMessage,
      finished_at: now,
      released_at: now,
    };
  }
  return {
    status: 'queued',
    controller_id: null,
    artifact_sha256: null,
    claimed_at: null,
    launch_granted_at: null,
    anchor: null,
    input_sha256: null,
    message: null,
    bytes: 0n,
    operations: 0n,
  };
};

/**
 * Rerun, never resume, for an analysis: delete its work directory and queue it again. A
 * published output stays; a cancelled one ends cancelled.
 */
export const requeueAnalysis = async (
  config: ExecutionControllerConfig,
  pool: Database,
  { org_id, analysis_id }: { org_id: string; analysis_id: string },
) => {
  const row = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, org_id);
    const found = await client
      .select()
      .from(analyses)
      .where(and(eq(analyses.org_id, org_id), eq(analyses.id, analysis_id)));
    return found[0] ? analysisRowSchema.parse(found[0]) : null;
  });
  if (!row?.controller_id || row.released_at) {
    return false;
  }
  const { controller_id } = row;
  const directory = analysisDirectory(config, row);
  await stopProviderReviews(config, directory);
  await rm(directory, { recursive: true, force: true });
  const reset = await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, org_id);
    return client
      .update(analyses)
      .set({
        ...settledAnalysis(row),
        reserved_bytes: 0n,
        reserved_operations: 0n,
        updated_at: now,
      })
      .where(
        and(
          eq(analyses.org_id, org_id),
          eq(analyses.id, analysis_id),
          eq(analyses.controller_id, controller_id),
          requeueAllowed(analyses.controller_id, config),
          isNull(analyses.released_at),
        ),
      )
      .returning({ id: analyses.id });
  });
  return reset.length > 0;
};
