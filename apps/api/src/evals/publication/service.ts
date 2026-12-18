import { sql } from 'drizzle-orm';
import { ApiError } from '@malm/contracts';
import { executionVisibilityResponseSchema } from '@malm/eval-contracts';
import type { z } from 'zod';
import type { Transaction } from '../../database/connection.ts';

type Scope = { org: string; execution: string };

export const redactionUnchecked = () =>
  new ApiError({
    status: 409,
    code: 'EXECUTION_REDACTION_UNCHECKED',
    message: 'The run has not passed the redaction check, so it cannot be made public.',
    hint: 'Wait until the run and any regrade have finished and its report is rendered, which runs the redaction check, then try again.',
  });

export const resultsNotFound = () =>
  new ApiError({
    status: 404,
    code: 'EXECUTION_RESULTS_NOT_FOUND',
    message: 'The run has no stored results, so it cannot be made public.',
    hint: 'Wait for the run to finish and its report to be rendered, or rerun the run, then try again.',
  });

/**
 * Record a switch request for a run; the request that arrived last wins. `scope.requestedAt` is the database clock
 * when the request arrived (absent: now), so an older request that commits late changes nothing. `public`
 * starts a pending copy (the publisher finishes it). `private` changes the row at once and
 * deletes nothing; a run that was never published gets a private row so a late publish loses.
 * Returns the row as it stands after the write.
 */
export const switchVisibility = async (
  client: Transaction,
  scope: Scope & { requestedAt?: string },
  visibility: 'public' | 'private',
): Promise<z.infer<typeof executionVisibilityResponseSchema>> => {
  await client.execute(
    sql`INSERT INTO malm.publications
        (org_id,execution_id,visibility,request_id,copy_state,requested_at)
        VALUES (${scope.org}::uuid,${scope.execution}::uuid,${visibility},gen_random_uuid(),'pending',COALESCE(${scope.requestedAt ?? null}::timestamptz,clock_timestamp()))
        ON CONFLICT (org_id,execution_id) DO UPDATE SET visibility=excluded.visibility,
          request_id=excluded.request_id,requested_at=excluded.requested_at,
          copy_state=CASE WHEN excluded.visibility='public' THEN 'pending' ELSE publications.copy_state END
        WHERE publications.requested_at<=excluded.requested_at`,
  );
  const current = await client.execute(
    sql`SELECT visibility,CASE WHEN visibility='public' THEN copy_state END AS copy_state FROM malm.publications
        WHERE org_id=${scope.org}::uuid AND execution_id=${scope.execution}::uuid`,
  );
  return executionVisibilityResponseSchema.parse(current.rows[0]);
};
