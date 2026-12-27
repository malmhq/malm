import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import { evalAgentPlan, planLoginRefused } from '@malm/eval-contracts';
import type { Transaction } from '../../database/connection.ts';
import { recordPlanLoginUse } from '../../secrets/plan-login-use.ts';
import type { analysisRowSchema } from './analysis.schema.ts';

/** An analyst on a plan says whether that login works: it completed, or the provider refused it. */
export const recordAnalystLogin = async (
  client: Transaction,
  row: z.infer<typeof analysisRowSchema>,
  { status, message = '' }: { status: string; message?: string },
) => {
  const plan = evalAgentPlan(row.reviewer_agent);
  const refused = plan !== null && status === 'error' && planLoginRefused(plan, message);
  if (plan && (refused || status === 'completed')) {
    await recordPlanLoginUse(client, {
      orgId: row.org_id,
      plan,
      usedAt: sql`(SELECT claimed_at FROM malm.analyses WHERE org_id=${row.org_id}::uuid AND id=${row.id}::uuid)`,
      refused,
    });
  }
};
