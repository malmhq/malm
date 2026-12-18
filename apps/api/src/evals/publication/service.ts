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
    hint: 'Render the report of the run, which runs the redaction check, then try again.',
  });

/**
 * Record the newest switch request for a run in one statement; the last request to commit wins.
 * `public` starts a pending copy (the publisher finishes it). `private` changes the row at once
 * and deletes nothing; a run that was never published has no row, so it stays private.
 */
export const switchVisibility = async (
  client: Transaction,
  scope: Scope,
  visibility: 'public' | 'private',
): Promise<z.infer<typeof executionVisibilityResponseSchema>> => {
  const result = await client.execute(
    visibility === 'public'
      ? sql`INSERT INTO malm.publications
          (org_id,execution_id,visibility,request_id,copy_state,requested_at)
          VALUES (${scope.org}::uuid,${scope.execution}::uuid,'public',gen_random_uuid(),'pending',now())
          ON CONFLICT (org_id,execution_id) DO UPDATE SET visibility='public',
            request_id=excluded.request_id,copy_state='pending',requested_at=excluded.requested_at
          RETURNING visibility,copy_state`
      : sql`UPDATE malm.publications SET visibility='private',request_id=gen_random_uuid(),requested_at=now()
          WHERE org_id=${scope.org}::uuid AND execution_id=${scope.execution}::uuid
          RETURNING visibility,copy_state`,
  );
  return executionVisibilityResponseSchema.parse(
    result.rows[0] ?? { visibility: 'private', copy_state: null },
  );
};
