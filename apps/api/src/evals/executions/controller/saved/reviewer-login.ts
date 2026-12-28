import { sql } from 'drizzle-orm';
import { evalAgentPlan, planErrorRefused, type ControllerScope } from '@malm/eval-contracts';
import type { Database } from '../../../../database/connection.ts';
import { recordPlanLoginUse } from '../../../../secrets/plan-login-use.ts';
import { scopeControllerSecrets } from '../credential-gates.ts';

/** A reviewer on a plan says whether that login works, unless its review failed for another reason. */
export const recordReviewerLogin = async (
  pool: Database,
  review: Pick<ControllerScope, 'org_id' | 'execution_id' | 'request_id' | 'trial_id'>,
  {
    agent,
    errors,
  }: { agent: { auth: { kind: string } }; errors: readonly { explanation: string }[] },
) => {
  const plan = evalAgentPlan(agent);
  if (!plan) {
    return;
  }
  const refused = errors.some(({ explanation }) => planErrorRefused(plan, explanation));
  if (!refused && errors.length > 0) {
    return;
  }
  const { org_id, execution_id, request_id, trial_id } = review;
  await pool.transaction(async (client) => {
    await scopeControllerSecrets(client, org_id);
    await recordPlanLoginUse(client, {
      plan,
      usedAt: sql`(SELECT claimed_at FROM malm.trial_actions WHERE org_id=${org_id}::uuid AND execution_id=${execution_id}::uuid AND request_id=${request_id}::uuid AND trial_id=${trial_id})`,
      refused,
    });
  });
};
