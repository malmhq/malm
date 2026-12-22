import { and, eq } from 'drizzle-orm';
import { ApiError, newId } from '@malm/contracts';
import { opencodeGoPlanValue } from '@malm/eval-contracts';
import type { Transaction } from '../database/connection.ts';
import { opencodeGoSignIns } from '../evals/database/tables/opencode-go-sign-ins.ts';
import { secrets } from '../evals/database/tables/secrets.ts';
import type { SecretCipher } from './encryption.ts';
import {
  firstWorkspace,
  opencodeUnavailable,
  requestDeviceCode,
  requestDeviceToken,
} from './opencode-device.ts';
import { changeSecret, createSecret } from './service.ts';

/** Runs work in one short organization transaction; no OpenCode call is made inside one. */
type Write = <T>(work: (db: Transaction, org: { id: string }) => Promise<T>) => Promise<T>;
type SignIn = { write: Write; cipher: SecretCipher; userId: string };

/** Longer than the calls of one check, so no second check polls while the first is out. */
const claimMs = 30_000;

const after = (milliseconds: number) => new Date(Date.now() + milliseconds);

const owned = (orgId: string, id: string, userId: string) =>
  and(
    eq(opencodeGoSignIns.org_id, orgId),
    eq(opencodeGoSignIns.id, id),
    eq(opencodeGoSignIns.user_id, userId),
  );

const signInNotFound = () =>
  new ApiError({ status: 404, code: 'NOT_FOUND', message: 'Resource not found.' });

/** Starts a sign-in, replacing the person's earlier one. */
export const startSignIn = async ({ write, cipher, userId }: SignIn) => {
  const device = await requestDeviceCode();
  const id = newId();
  const expiresAt = after(device.expires_in * 1000);
  await write(async (db, org) => {
    const row = {
      id,
      ...cipher.encrypt(device.device_code, { org_id: org.id, id, revision: 1 }),
      interval_seconds: device.interval,
      next_poll_at: after(device.interval * 1000),
      expires_at: expiresAt,
    };
    await db
      .insert(opencodeGoSignIns)
      .values({ ...row, org_id: org.id, user_id: userId })
      .onConflictDoUpdate({
        target: [opencodeGoSignIns.org_id, opencodeGoSignIns.user_id],
        set: row,
      });
  });
  return {
    id,
    user_code: device.user_code,
    verification_uri: device.verification_uri,
    expires_at: expiresAt.toISOString(),
    interval_seconds: device.interval,
  };
};

/** Saves the approved login as the organization's `opencode-go-plan`, replacing one it has. */
const savePlan = async (
  db: Transaction,
  plan: { orgId: string; cipher: SecretCipher; value: string; expiresAt: Date },
) => {
  const { orgId, cipher, value, expiresAt } = plan;
  const name = 'opencode-go-plan';
  const [existing] = await db
    .select({ id: secrets.id, revision: secrets.revision })
    .from(secrets)
    .where(and(eq(secrets.org_id, orgId), eq(secrets.name, name), eq(secrets.status, 'active')));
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
        input: { name, use: 'plan', auth: { type: 'static' }, destinations: [], value },
        cipher,
      });
  // No request body can name an expiry, so only this sign-in records one.
  await db.update(secrets).set({ expires_at: expiresAt }).where(eq(secrets.id, saved.id));
};

type Claim = { interval: number; deviceCode: string | undefined };

/**
 * Takes the next poll of a sign-in: `deviceCode` is set only when OpenCode may be asked now, so
 * the polling interval holds however often the browser asks.
 */
const claimPoll = ({ write, cipher, userId }: SignIn, id: string) =>
  write(async (db, org): Promise<Claim | 'expired'> => {
    const [row] = await db
      .select()
      .from(opencodeGoSignIns)
      .where(owned(org.id, id, userId))
      .for('update');
    if (!row) {
      throw signInNotFound();
    }
    if (row.expires_at.getTime() <= Date.now()) {
      await db.delete(opencodeGoSignIns).where(owned(org.id, id, userId));
      return 'expired';
    }
    if (row.next_poll_at.getTime() > Date.now()) {
      return { interval: row.interval_seconds, deviceCode: undefined };
    }
    await db
      .update(opencodeGoSignIns)
      .set({ next_poll_at: after(claimMs) })
      .where(owned(org.id, id, userId));
    return {
      interval: row.interval_seconds,
      deviceCode: cipher.decrypt({ ...row, revision: 1 }),
    };
  });

const schedulePoll = ({ write, userId }: SignIn, id: string, interval: number) =>
  write(async (db, org) => {
    await db
      .update(opencodeGoSignIns)
      .set({ interval_seconds: interval, next_poll_at: after(interval * 1000) })
      .where(owned(org.id, id, userId));
  });

const end = ({ write, userId }: SignIn, id: string) =>
  write(async (db, org) => {
    await db.delete(opencodeGoSignIns).where(owned(org.id, id, userId));
  });

/** Ends an approved sign-in: it works once, so the row goes with the save. */
const finish = async (
  signIn: SignIn,
  id: string,
  token: { access_token: string; expires_in: number; org_id?: string | null | undefined },
) => {
  const expiresAt = after(token.expires_in * 1000);
  let workspace: string | null;
  try {
    workspace = token.org_id ?? (await firstWorkspace(token.access_token));
  } catch (error) {
    // The device code is spent, so this sign-in cannot be asked again.
    await end(signIn, id);
    throw error;
  }
  const value = opencodeGoPlanValue({ token: token.access_token, workspace });
  await signIn.write(async (db, org) => {
    const deleted = await db
      .delete(opencodeGoSignIns)
      .where(owned(org.id, id, signIn.userId))
      .returning({ id: opencodeGoSignIns.id });
    if (deleted.length === 0) {
      throw signInNotFound();
    }
    await savePlan(db, { orgId: org.id, cipher: signIn.cipher, value, expiresAt });
  });
};

/** OpenCode has no token: only its own refusal or expiry ends the sign-in. */
const unapproved = async (
  signIn: SignIn,
  id: string,
  { error, interval }: { error: string; interval: number },
) => {
  if (error === 'authorization_pending' || error === 'slow_down') {
    const next = error === 'slow_down' ? interval + 5 : interval;
    await schedulePoll(signIn, id, next);
    return { status: 'pending' as const, interval_seconds: next };
  }
  if (error === 'access_denied' || error === 'expired_token') {
    await end(signIn, id);
    return {
      status: error === 'expired_token' ? ('expired' as const) : ('denied' as const),
      interval_seconds: interval,
    };
  }
  await schedulePoll(signIn, id, interval);
  throw opencodeUnavailable();
};

/** Asks OpenCode once, when its interval allows, and saves the login when it was approved. */
export const checkSignIn = async (signIn: SignIn, id: string) => {
  const claim = await claimPoll(signIn, id);
  if (claim === 'expired') {
    return { status: 'expired' as const, interval_seconds: 1 };
  }
  const { interval, deviceCode } = claim;
  if (deviceCode === undefined) {
    return { status: 'pending' as const, interval_seconds: interval };
  }
  let token;
  try {
    token = await requestDeviceToken(deviceCode);
  } catch {
    await schedulePoll(signIn, id, interval);
    throw opencodeUnavailable();
  }
  if ('access_token' in token) {
    await finish(signIn, id, token);
    return { status: 'approved' as const, interval_seconds: interval };
  }
  return unapproved(signIn, id, { error: token.error, interval });
};
