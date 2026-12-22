import { eq, sql } from 'drizzle-orm';
import type { Transaction } from '../database/connection.ts';
import { secrets } from '../evals/database/tables/secrets.ts';
import { secretMetadata } from './service.ts';

// Listed only on request: released CLIs reject a secret with a field they do not know.
export const listSecrets = async (db: Transaction, orgId: string, include?: 'expires_at') => ({
  items: (
    await db
      .select()
      .from(secrets)
      .where(eq(secrets.org_id, orgId))
      // Active secrets fill the page first, so a disabled row can never hide one.
      .orderBy(sql`(case when ${secrets.status} = 'active' then 0 else 1 end)`, secrets.name)
      .limit(64)
  ).map((row) => ({
    ...secretMetadata(row),
    ...(include && row.expires_at && { expires_at: row.expires_at.toISOString() }),
  })),
  // Every active secret fits the page (the cap is 64); disabled rows follow and may be cut off.
  next_cursor: null,
});
