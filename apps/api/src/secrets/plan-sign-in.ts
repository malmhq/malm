import { and, eq } from 'drizzle-orm';
import { ApiError, newId } from '@malm/contracts';
import type { Transaction } from '../database/connection.ts';
import { planSignIns } from '../evals/database/tables/plan-sign-ins.ts';
import { secrets } from '../evals/database/tables/secrets.ts';
import type { SecretCipher } from './encryption.ts';
import type { ClaudeClient } from './claude-client.schema.ts';
import { claudeProvider } from './claude-device.ts';
import { chatgptProvider } from './openai-device.ts';
import { opencodeGoProvider } from './opencode-device.ts';
import type { PlanLogin, PlanProvider } from './plan-provider.ts';
import { changeSecret, createSecret } from './service.ts';

/** Runs work in one short organization transaction; no provider call is made inside one. */
type Write = <T>(work: (db: Transaction, org: { id: string }) => Promise<T>) => Promise<T>;
type SignIn = {
  write: Write;
  cipher: SecretCipher;
  userId: string;
  claudeClient?: ClaudeClient | undefined;
};

/** The plans that can be signed in to; each is saved as the secret of the same name. */
const providers = {
  'opencode-go-plan': () => opencodeGoProvider,
  'chatgpt-plan': () => chatgptProvider,
  'claude-plan': claudeProvider,
} satisfies Record<string, (claudeClient?: ClaudeClient) => PlanProvider>;
type Plan = keyof typeof providers;
const isPlan = (name: string): name is Plan => Object.hasOwn(providers, name);

/** Longer than the calls of one check, so no second check polls while the first is out. */
const claimMs = 30_000;

const after = (milliseconds: number) => new Date(Date.now() + milliseconds);

const owned = (orgId: string, id: string, userId: string) =>
  and(eq(planSignIns.org_id, orgId), eq(planSignIns.id, id), eq(planSignIns.user_id, userId));

const signInNotFound = () =>
  new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Resource not found.' });

/** Starts a sign-in, replacing the person's earlier one. */
export const startSignIn = async ({ write, cipher, userId, claudeClient }: SignIn, plan: Plan) => {
  const device = await providers[plan](claudeClient).start();
  const id = newId();
  await write(async (db, org) => {
    const row = {
      id,
      plan,
      ...cipher.encrypt(device.pending, { org_id: org.id, id, revision: 1 }),
      interval_seconds: device.interval,
      next_poll_at: after(device.interval * 1000),
      expires_at: device.expiresAt,
    };
    await db
      .insert(planSignIns)
      .values({ ...row, org_id: org.id, user_id: userId })
      .onConflictDoUpdate({ target: [planSignIns.org_id, planSignIns.user_id], set: row });
  });
  return {
    id,
    user_code: device.user_code,
    verification_uri: device.verification_uri,
    expires_at: device.expiresAt.toISOString(),
    interval_seconds: device.interval,
  };
};

/** Saves the approved login as the organization's plan secret, replacing one it has. */
const savePlan = async (
  db: Transaction,
  {
    orgId,
    cipher,
    plan,
    login,
  }: { orgId: string; cipher: SecretCipher; plan: Plan; login: PlanLogin },
) => {
  const { value } = login;
  const [existing] = await db
    .select({ id: secrets.id, revision: secrets.revision })
    .from(secrets)
    .where(and(eq(secrets.org_id, orgId), eq(secrets.name, plan), eq(secrets.status, 'active')));
  const saved = existing
    ? await changeSecret(db, {
        orgId,
        id: existing.id,
        input: { expected_revision: existing.revision, value },
        replacing: true,
        cipher,
      })
    : await createSecret(db, {
        orgId,
        input: { name: plan, use: 'plan', auth: { type: 'static' }, destinations: [], value },
        cipher,
      });
  // No request body can name these, so only a sign-in records them.
  await db
    .update(secrets)
    .set({ expires_at: login.expiresAt ?? null, plan_type: login.planType ?? null })
    .where(eq(secrets.id, saved.id));
};

type Claim = { plan: Plan } & (
  | { expired: true }
  | {
      expired?: never;
      interval: number;
      poll: { provider: PlanProvider; pending: string } | undefined;
    }
);

/**
 * Takes the next poll of a sign-in: `poll` is set only when the provider may be asked now, so
 * the polling interval holds however often the browser asks.
 */
const claimPoll = ({ write, cipher, userId, claudeClient }: SignIn, id: string) =>
  write(async (db, org): Promise<Claim> => {
    const [row] = await db
      .select()
      .from(planSignIns)
      .where(owned(org.id, id, userId))
      .for('update');
    if (!row || !isPlan(row.plan)) {
      throw signInNotFound();
    }
    if (row.expires_at.getTime() <= Date.now()) {
      await db.delete(planSignIns).where(owned(org.id, id, userId));
      return { plan: row.plan, expired: true };
    }
    if (row.next_poll_at.getTime() > Date.now()) {
      return { plan: row.plan, interval: row.interval_seconds, poll: undefined };
    }
    await db
      .update(planSignIns)
      .set({ next_poll_at: after(claimMs) })
      .where(owned(org.id, id, userId));
    const pending = cipher.decrypt({ ...row, revision: 1 });
    return {
      plan: row.plan,
      interval: row.interval_seconds,
      poll: { provider: providers[row.plan](claudeClient), pending },
    };
  });

const schedulePoll = ({ write, userId }: SignIn, id: string, interval: number) =>
  write(async (db, org) => {
    await db
      .update(planSignIns)
      .set({ interval_seconds: interval, next_poll_at: after(interval * 1000) })
      .where(owned(org.id, id, userId));
  });

const end = ({ write, userId }: SignIn, id: string) =>
  write(async (db, org) => {
    await db.delete(planSignIns).where(owned(org.id, id, userId));
  });

/** Ends an approved sign-in: it works once, so the row goes with the save. */
const finish = async (
  signIn: SignIn,
  id: string,
  { plan, approved }: { plan: Plan; approved: () => Promise<PlanLogin> },
) => {
  let login: PlanLogin;
  try {
    login = await approved();
  } catch (error) {
    // The device code is spent, so this sign-in cannot be asked again.
    await end(signIn, id);
    throw error;
  }
  await signIn.write(async (db, org) => {
    const deleted = await db
      .delete(planSignIns)
      .where(owned(org.id, id, signIn.userId))
      .returning({ id: planSignIns.id });
    if (deleted.length === 0) {
      throw signInNotFound();
    }
    await savePlan(db, { orgId: org.id, cipher: signIn.cipher, plan, login });
  });
};

/** Asks the provider once, when its interval allows, and saves the login when it was approved. */
export const checkSignIn = async (signIn: SignIn, id: string) => {
  const claim = await claimPoll(signIn, id);
  if (claim.expired) {
    return { plan: claim.plan, status: 'expired' as const, interval_seconds: 1 };
  }
  const { plan, interval, poll } = claim;
  if (poll === undefined) {
    return { plan, status: 'pending' as const, interval_seconds: interval };
  }
  let result;
  try {
    result = await poll.provider.poll(poll.pending);
  } catch (error) {
    await schedulePoll(signIn, id, interval);
    throw error;
  }
  if (result.status === 'pending') {
    const next = result.slowDown ? interval + 5 : interval;
    await schedulePoll(signIn, id, next);
    return { plan, status: 'pending' as const, interval_seconds: next };
  }
  if (result.status === 'approved') {
    await finish(signIn, id, { plan, approved: result.login });
    return { plan, status: 'approved' as const, interval_seconds: interval };
  }
  await end(signIn, id);
  return { plan, status: result.status, interval_seconds: interval };
};
