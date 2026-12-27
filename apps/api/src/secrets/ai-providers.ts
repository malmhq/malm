import { and, eq } from 'drizzle-orm';
import type { z } from 'zod';
import { modelProviderSchema, type PlanAuth } from '@malm/eval-contracts';
import type { Transaction } from '../database/connection.ts';
import { secrets } from '../evals/database/tables/secrets.ts';
import type { SecretCipher } from './encryption.ts';
import { changeSecret } from './service.ts';

type Provider = z.infer<typeof modelProviderSchema>;

/** The plan secret a provider's login is saved as; its API key is the `model` secret named after it. */
export const providerPlans: Partial<Record<Provider, PlanAuth>> = {
  anthropic: 'claude-plan',
  openai: 'chatgpt-plan',
  'opencode-go': 'opencode-go-plan',
};

const activeSecrets = (db: Transaction, orgId: string) =>
  db
    .select()
    .from(secrets)
    .where(and(eq(secrets.org_id, orgId), eq(secrets.status, 'active')));

type Row = Awaited<ReturnType<typeof activeSecrets>>[number];

/** Everything saved for a provider, the plan login first: it is the one the state describes. */
const credentialsOf = (provider: Provider, rows: Row[]) => [
  ...rows.filter(({ use, name }) => use === 'plan' && name === providerPlans[provider]),
  ...rows.filter(({ use, name }) => use === 'model' && name === provider),
];

/** Only a sign-in the server made records an expiry. A refused login stopped working too. */
const stoppedWorking = ({ expires_at: expiresAt, sign_in_required_at: refusedAt }: Row) =>
  refusedAt !== null || (expiresAt !== null && expiresAt.getTime() <= Date.now());

const stateOf = (id: Provider, rows: Row[]) => {
  const [row] = credentialsOf(id, rows);
  if (!row) {
    return { id, state: 'disconnected' as const };
  }
  return {
    id,
    state: stoppedWorking(row) ? ('expired' as const) : ('connected' as const),
    method: row.use === 'plan' ? ('plan' as const) : ('key' as const),
    connected_at: row.updated_at.toISOString(),
    ...(row.expires_at && { expires_at: row.expires_at.toISOString() }),
    ...(row.plan_type && { plan_type: row.plan_type }),
    ...(row.sign_in_required_at && {
      sign_in_required_since: row.sign_in_required_at.toISOString(),
    }),
  };
};

export const listAiProviders = async (db: Transaction, orgId: string) => {
  const rows = await activeSecrets(db, orgId);
  return { items: modelProviderSchema.options.map((id) => stateOf(id, rows)) };
};

/** Disables every credential the provider has in the caller's transaction, so it is all or none. */
export const disconnectAiProvider = async (
  db: Transaction,
  { orgId, providerId, cipher }: { orgId: string; providerId: Provider; cipher: SecretCipher },
) => {
  for (const { id, revision } of credentialsOf(providerId, await activeSecrets(db, orgId))) {
    await changeSecret(db, {
      orgId,
      id,
      input: { expected_revision: revision },
      replacing: false,
      cipher,
    });
  }
  return { id: providerId, state: 'disconnected' as const };
};
