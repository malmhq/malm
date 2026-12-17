import { expect, test, vi } from 'vitest';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import {
  approveDevice,
  createOrganizationFor,
  fixture,
  goodSignIn,
  origin,
  pollDeviceToken,
  post,
  requestDeviceCode,
  resetRateLimits,
  signUpAs,
  suffix,
  useBuiltInAuthServer,
} from './built-in-auth.fixture.ts';
import { authLogger } from '../../apps/api/src/auth/built-in/auth-logger.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';

useBuiltInAuthServer({
  social: {
    google: { clientId: 'google-id', clientSecret: 'google-secret' },
    signUpOpen: true,
  },
});

const countOf = async (query: ReturnType<typeof sql>) => {
  const { db } = fixture();
  const rows = await db.execute<{ count: number }>(query);
  return rows.rows[0]?.count;
};

/**
 * Holds the user row for update, starts the request, waits until it is blocked
 * behind that lock, applies the change a provider link would make and commits.
 * The request passed its checks before the change and creates its access after it.
 */
const interleave = async <T>(
  userId: string,
  start: () => Promise<T>,
  change: (userId: string) => ReturnType<typeof sql>,
) => {
  const { db } = fixture();
  let pending: Promise<T> | undefined;
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT 1 FROM auth."user" WHERE id = ${userId} FOR UPDATE`);
    await tx.execute(change(userId));
    pending = start();
    for (;;) {
      const blocked = await db.execute<{ count: number }>(
        sql`SELECT count(*)::int AS count FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`,
      );
      if ((blocked.rows[0]?.count ?? 0) > 0) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  });
  if (!pending) {
    throw new Error('The request did not start.');
  }
  return pending;
};

const neutralize = (userId: string) => sql`
  WITH gone AS (DELETE FROM auth.account WHERE user_id = ${userId} AND provider_id = 'credential'),
       sessions AS (DELETE FROM auth.session WHERE user_id = ${userId})
  UPDATE auth."user" SET email_verified = true WHERE id = ${userId}`;

const sessionCount = (userId: string) =>
  countOf(sql`SELECT count(*)::int AS count FROM auth.session WHERE user_id = ${userId}`);

test.skipIf(!dbUrl)(
  'a password sign-in that passed before the link creates no session',
  async () => {
    const email = `social-race-signin-${suffix}@example.test`;
    const local = await signUpAs(email, 'race-signin');
    await fixture().db.execute(sql`DELETE FROM auth.session WHERE user_id = ${local.user.id}`);
    const response = await interleave(local.user.id, () => goodSignIn(email), neutralize);
    expect(response.status).toBe(401);
    expect(response.cookies.join('')).not.toContain('session_token=');
    expect(await sessionCount(local.user.id)).toBe(0);
  },
);

test.skipIf(!dbUrl)('a password change that passed before the link keeps no session', async () => {
  const local = await signUpAs(`social-race-change-${suffix}@example.test`, 'race-change');
  await resetRateLimits();
  const response = await interleave(
    local.user.id,
    () =>
      post(
        'change-password',
        {
          currentPassword: 'correct horse battery staple',
          newPassword: 'a different long password',
          revokeOtherSessions: true,
        },
        { token: local.token },
      ),
    neutralize,
  );
  expect(response.status).toBe(401);
  expect(await sessionCount(local.user.id)).toBe(0);
});

test.skipIf(!dbUrl)('a device approval that passed before the link is withdrawn', async () => {
  const local = await signUpAs(`social-race-approve-${suffix}@example.test`, 'race-approve');
  const organization = await createOrganizationFor(
    local.user.id,
    `Found230 Approve ${suffix}`,
    `found230-approve-${suffix}`,
  );
  const code = await requestDeviceCode();
  const response = await interleave(
    local.user.id,
    () => approveDevice(code.user_code, organization.id, local.token),
    neutralize,
  );
  expect(response.status).toBe(401);
  expect(
    await countOf(
      sql`SELECT count(*)::int AS count FROM auth.device_code WHERE device_code = ${code.device_code}`,
    ),
  ).toBe(0);
  expect((await pollDeviceToken(code.device_code)).status).toBe(400);
});

test.skipIf(!dbUrl)('a CLI exchange that passed before the link leaves no login', async () => {
  const local = await signUpAs(`social-race-token-${suffix}@example.test`, 'race-token');
  const organization = await createOrganizationFor(
    local.user.id,
    `Found230 Token ${suffix}`,
    `found230-token-${suffix}`,
  );
  const code = await requestDeviceCode();
  expect((await approveDevice(code.user_code, organization.id, local.token)).status).toBe(200);
  const response = await interleave(
    local.user.id,
    () => pollDeviceToken(code.device_code),
    (userId) => sql`UPDATE auth."user" SET email_verified = true WHERE id = ${userId}`,
  );
  expect(response.status).toBe(400);
  expect(
    await countOf(
      sql`SELECT count(*)::int AS count FROM auth.cli_token WHERE user_id = ${local.user.id} AND revoked_at IS NULL`,
    ),
  ).toBe(0);
});

test.skipIf(!dbUrl)(
  'an account with an unverified email cannot create an organization',
  async () => {
    const local = await signUpAs(`social-unverified-org-${suffix}@example.test`, 'unverified-org');
    await resetRateLimits();
    const refused = await post(
      'malm/organization/create',
      { name: 'Not yours' },
      { token: local.token },
    );
    expect({ status: refused.status, body: refused.body }).toStrictEqual({
      status: 403,
      body: {
        message: 'Verify your email address before you create an organization.',
        code: 'EMAIL_NOT_VERIFIED',
      },
    });
    expect(
      await countOf(
        sql`SELECT count(*)::int AS count FROM auth.organization WHERE created_by_user_id = ${local.user.id}`,
      ),
    ).toBe(0);
    const page = await (await fetch(`${origin}/members`)).text();
    expect(page).toContain('state.user.emailVerified !== true');
  },
);

test.skipIf(!dbUrl)('a failed insert logs its message and code but no parameter', async () => {
  const { db } = fixture();
  const secrets = ['secret-access-token', 'secret-id-token', 'secret-hash', 'leak@example.test'];
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const owner = await signUpAs(`social-log-${suffix}@example.test`, 'log');
    const insert = () =>
      db.execute(
        sql`INSERT INTO auth.account (id, account_id, provider_id, user_id, access_token, id_token, password) VALUES (gen_random_uuid(), ${secrets[3] ?? ''}, 'google', ${owner.user.id}, ${secrets[0] ?? ''}, ${secrets[1] ?? ''}, ${secrets[2] ?? ''})`,
      );
    await insert();
    const failure = await insert().catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(DrizzleQueryError);
    authLogger.log?.('error', 'Better auth was unable to query your database.', failure);
    authLogger.log?.('error', failure instanceof Error ? failure.message : '');
    const output = error.mock.calls.flat().join('\n');
    expect(output).toContain('Better auth was unable to query your database.');
    expect(output).toContain('23505');
    for (const secret of secrets) {
      expect(output).not.toContain(secret);
    }
  } finally {
    error.mockRestore();
  }
});
