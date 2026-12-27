import { and, eq, lte, lt, sql, type SQL } from 'drizzle-orm';
import type { PlanAuth } from '@malm/eval-contracts';
import type { Transaction } from '../database/connection.ts';
import { secrets } from '../evals/database/tables/secrets.ts';

/**
 * Records on an organization's plan login what one run learned from using it. `usedAt` is when
 * the run took it, so a run of an older login never marks its replacement.
 */
export const recordPlanLoginUse = async (
  client: Transaction,
  {
    orgId,
    plan,
    usedAt,
    refused,
  }: { orgId: string; plan: PlanAuth; usedAt: SQL; refused: boolean },
) => {
  const login = and(
    eq(secrets.org_id, orgId),
    eq(secrets.name, plan),
    eq(secrets.use, 'plan'),
    eq(secrets.status, 'active'),
  );
  await client
    .update(secrets)
    .set({
      sign_in_required_at: refused
        ? sql`COALESCE(${secrets.sign_in_required_at}, clock_timestamp())`
        : null,
    })
    .where(
      and(
        login,
        refused ? lte(secrets.updated_at, usedAt) : lt(secrets.sign_in_required_at, usedAt),
      ),
    );
};
