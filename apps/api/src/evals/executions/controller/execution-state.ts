import { sql } from 'drizzle-orm';
import type { Transaction } from '../../../database/connection.ts';

/**
 * Submission may create it, but a controller claim does too, so no controller write is a silent
 * no-op when the row is missing.
 */
export const ensureControllerExecutionState = (
  client: Transaction,
  scope: { org_id: string; execution_id: string },
) =>
  client.execute(
    sql`INSERT INTO malm.execution_states(execution_id,org_id) VALUES(${scope.execution_id}::uuid,${scope.org_id}::uuid) ON CONFLICT (execution_id) DO NOTHING`,
  );
