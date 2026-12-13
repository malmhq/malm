import type { Database } from '../../../../database/connection.ts';
import { sql } from 'drizzle-orm';
import { executionCapacityWaitSchema } from '@malm/eval-contracts';
import { scopeControllerConnections } from '../credential-gates.ts';

/** Record, or with null clear, that an execution's queued trials wait for the sandbox limit. Idempotent. */
export const recordCapacityWait = (
  pool: Database,
  target: { org_id: string; execution_id: string },
  limit: { limit: 'sandboxes'; limit_count: number } | null,
) =>
  pool.transaction(async (client) => {
    await scopeControllerConnections(client, target.org_id);
    const wait =
      limit === null
        ? null
        : executionCapacityWaitSchema.parse({ limit: 'sandboxes', limit_count: limit.limit_count });
    await client.execute(
      sql`UPDATE malm.execution_states SET capacity_wait=${wait === null ? null : JSON.stringify(wait)}::jsonb
        WHERE org_id=${target.org_id}::uuid AND execution_id=${target.execution_id}::uuid
        AND capacity_wait IS DISTINCT FROM ${wait === null ? null : JSON.stringify(wait)}::jsonb`,
    );
  });
