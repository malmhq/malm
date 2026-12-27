import { and, eq } from 'drizzle-orm';
import {
  evalAgentPlans,
  planDisplayName,
  planSignInRequiredCode,
  type EvalAgent,
  type PlanAuth,
} from '@malm/eval-contracts';
import type { Transaction } from '../../database/connection.ts';
import { secrets } from '../database/tables/secrets.ts';
import type { CredentialBlocker } from './credentials.ts';

/** The Claude login is a token the user pastes; the others only need the user's approval. */
const signIn = (plan: PlanAuth) => ({
  command: `malm ai-providers add ${plan}`,
  actor: plan === 'claude-plan' ? ('user' as const) : ('agent' as const),
});

const missing = (plan: PlanAuth): CredentialBlocker => ({
  code: 'TRIAL_PLAN_SECRET_MISSING',
  message: `The ${planDisplayName(plan)} plan login this evaluation needs is not saved.`,
  hint: `Run malm ai-providers add ${plan}, then run the evaluation again.`,
  fix: signIn(plan),
});

const signInRequired = (plan: PlanAuth): CredentialBlocker => ({
  code: planSignInRequiredCode,
  message: `The ${planDisplayName(plan)} plan login needs a new sign-in: it was refused or could not renew.`,
  hint: `Run malm ai-providers add ${plan}, then run the evaluation again.`,
  fix: signIn(plan),
});

/** Every plan the agents name needs the organization's active `plan` secret, still working. */
export const planBlockers = async (client: Transaction, agents: readonly EvalAgent[]) => {
  const blockers: CredentialBlocker[] = [];
  for (const plan of evalAgentPlans(agents)) {
    const [row] = await client
      .select({ sign_in_required_at: secrets.sign_in_required_at })
      .from(secrets)
      .where(and(eq(secrets.name, plan), eq(secrets.use, 'plan'), eq(secrets.status, 'active')));
    if (!row) {
      blockers.push(missing(plan));
    } else if (row.sign_in_required_at) {
      blockers.push(signInRequired(plan));
    }
  }
  return blockers;
};
