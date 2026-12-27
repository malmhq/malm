import { and, eq } from 'drizzle-orm';
import {
  evalAgentPlans,
  modelKeyVariable,
  modelProviderSchema,
  planDisplayName,
  planSignInRequiredCode,
  type EvalAgent,
  type PlanAuth,
} from '@malm/eval-contracts';
import type { Transaction } from '../../database/connection.ts';
import { providerPlans } from '../../secrets/ai-providers.ts';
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

/**
 * `connect` counts a login that stopped working as not connected, so it takes a new one. A server
 * without the Claude browser sign-in cannot connect a Claude plan, but `add` works on every server.
 */
const signInRequired = (plan: PlanAuth): CredentialBlocker => {
  const provider = modelProviderSchema.options.find((id) => providerPlans[id] === plan);
  const command =
    plan === 'claude-plan'
      ? `malm ai-providers add ${plan}`
      : `malm ai-providers connect ${String(provider)} --wait`;
  return {
    code: planSignInRequiredCode,
    message: `The ${planDisplayName(plan)} plan login needs a new sign-in: it was refused or could not renew.`,
    hint: `Run ${command}, then run the evaluation again.`,
    fix: { command, actor: 'user' },
  };
};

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

/** `connect` asks for a key only while nothing is saved for the provider, a plan login included. */
export const modelKeyFix = async (client: Transaction, provider: keyof typeof modelKeyVariable) => {
  const plan = providerPlans[provider];
  const [login] = plan
    ? await client
        .select({ id: secrets.id })
        .from(secrets)
        .where(and(eq(secrets.name, plan), eq(secrets.use, 'plan'), eq(secrets.status, 'active')))
    : [];
  const command = login
    ? `malm secrets add ${provider} --use model --from-env ${modelKeyVariable[provider]}`
    : `malm ai-providers connect ${provider} --wait`;
  return {
    hint: `Run ${command}, then run the evaluation again.`,
    fix: { command, actor: 'user' as const },
  };
};
