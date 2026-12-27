import { and, eq } from 'drizzle-orm';
import {
  evalAgentPlans,
  planDisplayName,
  type EvalAgent,
  type PlanAuth,
} from '@malm/eval-contracts';
import type { Transaction } from '../../database/connection.ts';
import { secrets } from '../database/tables/secrets.ts';
import type { CredentialBlocker } from './credentials.ts';

const missing = (plan: PlanAuth): CredentialBlocker => ({
  code: 'TRIAL_PLAN_SECRET_MISSING',
  message: `The ${planDisplayName(plan)} plan login this evaluation needs is not saved.`,
  hint: `Run malm ai-providers add ${plan}, then run the evaluation again.`,
  // The Claude login is a token the user pastes; the others only need the user's approval.
  fix: {
    command: `malm ai-providers add ${plan}`,
    actor: plan === 'claude-plan' ? 'user' : 'agent',
  },
});

/** Every plan the agents name needs the organization's active `plan` secret. */
export const planBlockers = async (client: Transaction, agents: readonly EvalAgent[]) => {
  const blockers: CredentialBlocker[] = [];
  for (const plan of evalAgentPlans(agents)) {
    const [row] = await client
      .select({ id: secrets.id })
      .from(secrets)
      .where(and(eq(secrets.name, plan), eq(secrets.use, 'plan'), eq(secrets.status, 'active')));
    if (!row) {
      blockers.push(missing(plan));
    }
  }
  return blockers;
};
