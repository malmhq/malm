import { sql, type SQL } from 'drizzle-orm';
import type { PlanAuth } from '@malm/eval-contracts';
import type { Transaction } from '../database/connection.ts';

/**
 * Records what one run learned from using the plan login of the transaction's organization.
 * `usedAt` is when the run took it, so a run of an older login never marks its replacement. The
 * controller may not write secrets, so a definer function (migration 0034) sets this one column.
 */
export const recordPlanLoginUse = async (
  client: Transaction,
  { plan, usedAt, refused }: { plan: PlanAuth; usedAt: SQL; refused: boolean },
) => {
  await client.execute(sql`SELECT malm.record_plan_login_use(${plan}, ${usedAt}, ${refused})`);
};
