import { and, eq } from 'drizzle-orm';
import { parseJson } from '@malm/contracts';
import {
  evalAgentPlans,
  opencodeGoPlanExpiry,
  planMinimumLifetimeMs,
  planDisplayName,
  type EvalAgent,
  type PlanAuth,
} from '@malm/eval-contracts';
import type { Transaction } from '../../database/connection.ts';
import { readCredentialsPayload, type SecretCipher } from '../../secrets/encryption.ts';
import { secrets } from '../database/tables/secrets.ts';
import type { CredentialBlocker } from './credentials.ts';
import { accessTokenClaimsSchema, chatgptLoginSchema } from './plan-admission.schema.ts';

/** Unreadable counts as stale: the value is never echoed. */
const chatgptLoginIsStale = (value: string) => {
  try {
    const { access_token: token } = chatgptLoginSchema.parse(parseJson(value)).tokens;
    const { exp } = accessTokenClaimsSchema.parse(
      parseJson(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString()),
    );
    return exp * 1000 - Date.now() < planMinimumLifetimeMs;
  } catch {
    return true;
  }
};

const missing = (plan: PlanAuth): CredentialBlocker => ({
  code: 'TRIAL_PLAN_SECRET_MISSING',
  message: `The ${planDisplayName(plan)} plan login this evaluation needs is not saved.`,
  hint: `Run malm ai-providers add ${plan}, then run the evaluation again.`,
});

/** Whether a decrypted login ends too soon; a Go API key has no expiry, so no check. */
const loginIsStale = (plan: PlanAuth, value: string) =>
  plan === 'chatgpt-plan'
    ? chatgptLoginIsStale(value)
    : (opencodeGoPlanExpiry(value) ?? Infinity) - Date.now() < planMinimumLifetimeMs;

/** The blocker one plan's saved login raises, if any. */
const planBlocker = async (client: Transaction, plan: PlanAuth, cipher?: SecretCipher) => {
  const [row] = await client
    .select()
    .from(secrets)
    .where(and(eq(secrets.name, plan), eq(secrets.use, 'plan'), eq(secrets.status, 'active')));
  // Without a key file no secret can exist, so its value cannot be read either.
  if (!row || (plan !== 'claude-plan' && !cipher)) {
    return missing(plan);
  }
  if (plan === 'claude-plan' || !cipher) {
    return undefined;
  }
  if (loginIsStale(plan, readCredentialsPayload(cipher, row).value ?? '')) {
    return {
      code: 'TRIAL_PLAN_SECRET_STALE',
      message: `The saved ${planDisplayName(plan)} plan login expires within 12 hours.`,
      hint: `Run malm ai-providers add ${plan} again.`,
    } satisfies CredentialBlocker;
  }
  return undefined;
};

/** Every plan the agents name needs the organization's active `plan` secret, still valid. */
export const planBlockers = async (
  client: Transaction,
  agents: readonly EvalAgent[],
  cipher?: SecretCipher,
) => {
  const blockers: CredentialBlocker[] = [];
  for (const plan of evalAgentPlans(agents)) {
    const blocker = await planBlocker(client, plan, cipher);
    if (blocker) {
      blockers.push(blocker);
    }
  }
  return blockers;
};
