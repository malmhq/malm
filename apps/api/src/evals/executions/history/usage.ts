import { sql } from 'drizzle-orm';
import { usageSchema } from '@malm/eval-contracts';
import type { Transaction } from '../../../database/connection.ts';

/** A trial counts once, when its first attempt is created; retries and regrades add none. */
export const readUsage = async (client: Transaction, orgId: string) => {
  const { rows } = await client.execute(
    sql`SELECT count(*)::int AS trials_this_month FROM malm.attempts
      WHERE org_id=${orgId}::uuid AND attempt=1
        AND created_at >= date_trunc('month', now(), 'UTC')`,
  );
  return usageSchema.parse(rows[0]);
};
