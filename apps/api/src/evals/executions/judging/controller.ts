import { sql } from 'drizzle-orm';
import type { Transaction } from '../../../database/connection.ts';
import type { ObjectStore } from '@malm/object-storage';
import { ApiError } from '@malm/contracts';
import { reviewCheckpointFits } from '@malm/eval-contracts';
import {
  readControllerResultRow,
  readControllerResultCheckpoint,
  type ExecutionScope,
} from '../../results/controller.ts';
import {
  readControllerSavedResultRow,
  readControllerSavedCheckpoint,
} from '../../results/controller-saved.ts';
import { controllerSavedGradeRowSchema } from '../../results/controller-saved.schema.ts';
import { selectReviewSources } from './sources.ts';

export const readControllerReviewSource = async (
  client: Transaction,
  scope: ExecutionScope,
  trial: { trial_id: string; attempt: number },
) => {
  const { org_id: org, evaluation_id: evaluation, execution_id: execution } = scope;
  const native = await readControllerResultRow(client, scope, trial);
  const latest = await client.execute(
    sql`SELECT grade_id FROM malm.trial_actions WHERE org_id=${org}::uuid AND execution_id=${execution}::uuid AND trial_id=${trial.trial_id} AND attempt=${trial.attempt} AND state='verified' AND kind IN ('grade','review') ORDER BY created_at DESC LIMIT 1`,
  );
  const gradeId = latest.rows[0]
    ? controllerSavedGradeRowSchema.parse(latest.rows[0]).grade_id
    : null;
  return {
    native,
    saved: gradeId
      ? await readControllerSavedResultRow(client, {
          org,
          evaluation,
          execution,
          trial: trial.trial_id,
          attempt: trial.attempt,
          gradeId,
        })
      : null,
    trial,
  };
};

/** Storage validation runs outside tenant transactions; admission later rechecks the parent hash. */
export const checkControllerReviewSource = async (
  row: Awaited<ReturnType<typeof readControllerReviewSource>>,
  { store, bucket }: { store: ObjectStore; bucket: string },
  signal: AbortSignal,
) => {
  const native = await readControllerResultCheckpoint({ store, bucket }, row.native, signal);
  const saved = row.saved
    ? await readControllerSavedCheckpoint({ store, bucket, row: row.saved, signal })
    : null;
  const baseline = {
    ...native,
    files: saved?.files ?? native.files,
    attempts: saved ? [saved.attempt] : native.attempts,
  };
  const result = await selectReviewSources({
    baseline,
    trials: [row.trial],
    config: row.native.config_snapshot,
    store,
    bucket,
    prefix: row.native.prefix,
    signal,
  });
  if (!reviewCheckpointFits(baseline, 1, result.reviews)) {
    throw new ApiError({
      status: 409,
      code: 'REVIEW_BASELINE_LIMIT',
      message: 'Saved evidence has insufficient judging capture capacity.',
    });
  }
  return result;
};
