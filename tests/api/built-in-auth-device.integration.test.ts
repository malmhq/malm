import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import {
  adminResetOutputSchema,
  cliTokenPairSchema,
  deviceErrorSchema,
} from './built-in-auth.schema.ts';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  baseUrl,
  suffix,
  origin,
  fixture,
  post,
  resetRateLimits,
  signUp,
  createOrganizationFor,
  adminEnv,
  adminOutput,
  tokenFromLink,
  resetPasswordWith,
  CLI_CLIENT,
  requestDeviceCode,
  pollDeviceToken,
  approveDevice,
  approvedCliPair,
  withoutOwnerGuard,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

/** GET /device, the endpoint the approval page uses to claim and show a code. */
const readDeviceStatus = async (userCode: string, token?: string) => {
  const response = await fetch(
    `${origin}/api/auth/device?user_code=${encodeURIComponent(userCode)}`,
    {
      headers: {
        origin: baseUrl,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    },
  );
  return { status: response.status, body: await response.json() };
};

const refreshCliToken = (refreshToken: string) =>
  post('cli/token/refresh', { refresh_token: refreshToken });

test.skipIf(!dbUrl)(
  'a CLI device grant issues an org-bound access token and a rotating 30-day refresh token',
  async () => {
    const { db, builtInAuth } = fixture();
    const { user, organization, pair } = await approvedCliPair('happy');

    expect({
      token_type: pair.token_type,
      expires_in: pair.expires_in,
      refresh_expires_in: pair.refresh_expires_in,
    }).toStrictEqual({ token_type: 'Bearer', expires_in: 3600, refresh_expires_in: 2_592_000 });
    // The request hook routes on the access prefix; neither starts with `malm_`,
    // which belongs to organization API keys.
    expect({
      access: pair.access_token.slice(0, 'mcli_at_'.length),
      refresh: pair.refresh_token.slice(0, 'mcli_rt_'.length),
    }).toStrictEqual({ access: 'mcli_at_', refresh: 'mcli_rt_' });
    await expect(builtInAuth.verifyCliAccessToken(pair.access_token)).resolves.toStrictEqual({
      actor: { kind: 'user', id: user.user.id },
      org_id: organization.id,
      organization_name: organization.name,
      oauth_role: 'org:admin',
      member_role: 'owner',
    });

    const rows = await db.execute<{
      kind: string;
      organization_id: string;
      token_sha256: string;
      expires_in_s: number;
    }>(sql`
      SELECT kind, organization_id, token_sha256,
        (EXTRACT(EPOCH FROM (expires_at - now())))::int AS expires_in_s
      FROM auth.cli_token WHERE user_id = ${user.user.id} ORDER BY kind
    `);
    expect(rows.rows.map(({ kind, organization_id }) => ({ kind, organization_id }))).toStrictEqual(
      [
        { kind: 'access', organization_id: organization.id },
        { kind: 'refresh', organization_id: organization.id },
      ],
    );
    const hash = (value: string) => createHash('sha256').update(value).digest('hex');
    expect(rows.rows.map((row) => row.token_sha256)).toStrictEqual([
      hash(pair.access_token),
      hash(pair.refresh_token),
    ]);
    expect(Math.abs((rows.rows[0]?.expires_in_s ?? 0) - 3600)).toBeLessThan(60);
    expect(Math.abs((rows.rows[1]?.expires_in_s ?? 0) - 2_592_000)).toBeLessThan(120);

    await db.execute(
      sql`UPDATE auth.cli_token SET expires_at = now() - interval '1 second' WHERE user_id = ${user.user.id} AND kind = 'access'`,
    );
    await expect(builtInAuth.verifyCliAccessToken(pair.access_token)).rejects.toMatchObject({
      status: 401,
      code: 'ORG_CLI_TOKEN_INVALID',
    });
    await expect(builtInAuth.verifyCliAccessToken('unknown-token')).rejects.toMatchObject({
      status: 401,
      code: 'ORG_CLI_TOKEN_INVALID',
    });
  },
);

test.skipIf(!dbUrl)(
  'the status endpoint the approval page reads shows the pending code',
  async () => {
    const code = await requestDeviceCode();
    expect(await readDeviceStatus(code.user_code)).toStrictEqual({
      status: 200,
      body: { user_code: code.user_code, status: 'pending' },
    });
  },
);

test.skipIf(!dbUrl)('the device grant refuses any client other than malm-cli', async () => {
  await resetRateLimits();
  const refused = await post('device/code', { client_id: 'other-cli' });
  expect({
    status: refused.status,
    error: deviceErrorSchema.parse(refused.body).error,
  }).toStrictEqual({ status: 400, error: 'invalid_client' });

  const code = await requestDeviceCode();
  const polled = await pollDeviceToken(code.device_code, 'other-cli');
  expect({
    status: polled.status,
    error: deviceErrorSchema.parse(polled.body).error,
  }).toStrictEqual({ status: 400, error: 'invalid_client' });
});

test.skipIf(!dbUrl)('the plugin session-token exchange is disabled', async () => {
  const response = await fetch(`${origin}/api/auth/device/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: baseUrl },
    body: JSON.stringify({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      device_code: 'unused',
      client_id: CLI_CLIENT,
    }),
  });
  expect({ status: response.status }).toStrictEqual({ status: 404 });
});

test.skipIf(!dbUrl)('an expired device code answers expired_token', async () => {
  const { db } = fixture();
  const code = await requestDeviceCode();
  await db.execute(
    sql`UPDATE auth.device_code SET expires_at = now() - interval '1 minute' WHERE device_code = ${code.device_code}`,
  );
  const polled = await pollDeviceToken(code.device_code);
  expect({
    status: polled.status,
    error: deviceErrorSchema.parse(polled.body).error,
  }).toStrictEqual({ status: 400, error: 'expired_token' });
});

test.skipIf(!dbUrl)('an approved device code is single use', async () => {
  const user = await signUp('cli-single-use');
  const organization = await createOrganizationFor(
    user.user.id,
    `Found231a Single Use ${suffix}`,
    `found231a-single-use-${suffix}`,
  );
  const code = await requestDeviceCode();
  const approved = await approveDevice(code.user_code, organization.id, user.token);
  expect({ status: approved.status }).toStrictEqual({ status: 200 });
  const first = await pollDeviceToken(code.device_code);
  expect({ status: first.status }).toStrictEqual({ status: 200 });
  const second = await pollDeviceToken(code.device_code);
  expect({
    status: second.status,
    error: deviceErrorSchema.parse(second.body).error,
  }).toStrictEqual({ status: 400, error: 'invalid_grant' });
});

test.skipIf(!dbUrl)('a denied device code answers access_denied', async () => {
  const user = await signUp('cli-denied');
  const code = await requestDeviceCode();

  // Denying requires claiming the code first, so a stranger cannot deny it.
  const unclaimed = await post(
    'cli/device/deny',
    { userCode: code.user_code },
    { token: user.token },
  );
  expect({
    status: unclaimed.status,
    error: deviceErrorSchema.parse(unclaimed.body).error,
  }).toStrictEqual({ status: 400, error: 'invalid_request' });
  const claimed = await readDeviceStatus(code.user_code, user.token);
  expect(claimed.status).toStrictEqual(200);

  const denied = await post('cli/device/deny', { userCode: code.user_code }, { token: user.token });
  expect({ status: denied.status }).toStrictEqual({ status: 200 });
  const polled = await pollDeviceToken(code.device_code);
  expect({
    status: polled.status,
    error: deviceErrorSchema.parse(polled.body).error,
  }).toStrictEqual({ status: 400, error: 'access_denied' });
});

test.skipIf(!dbUrl)('polling faster than the interval answers slow_down', async () => {
  const code = await requestDeviceCode();
  const pending = await pollDeviceToken(code.device_code);
  expect({
    status: pending.status,
    error: deviceErrorSchema.parse(pending.body).error,
  }).toStrictEqual({ status: 400, error: 'authorization_pending' });
  const tooFast = await pollDeviceToken(code.device_code);
  expect({
    status: tooFast.status,
    error: deviceErrorSchema.parse(tooFast.body).error,
  }).toStrictEqual({ status: 400, error: 'slow_down' });
});

test.skipIf(!dbUrl)('approval for an organization the user is not in is refused', async () => {
  const owner = await signUp('cli-foreign-org');
  const foreign = await signUp('cli-foreign-org-other');
  await createOrganizationFor(
    owner.user.id,
    `Found231a Foreign ${suffix}`,
    `found231a-foreign-${suffix}`,
  );
  const foreignOrganization = await createOrganizationFor(
    foreign.user.id,
    `Found231a Foreign Other ${suffix}`,
    `found231a-foreign-other-${suffix}`,
  );
  const code = await requestDeviceCode();
  const refused = await approveDevice(code.user_code, foreignOrganization.id, owner.token);
  expect({
    status: refused.status,
    error: deviceErrorSchema.parse(refused.body).error,
  }).toStrictEqual({ status: 403, error: 'ORG_MEMBERSHIP_REQUIRED' });
  const pending = await pollDeviceToken(code.device_code);
  expect(deviceErrorSchema.parse(pending.body).error).toBe('authorization_pending');
});

test.skipIf(!dbUrl)(
  'a reused refresh token revokes the family, including the newest access token',
  async () => {
    const { db, builtInAuth } = fixture();
    const { user, pair } = await approvedCliPair('rotate');

    const rotated = await refreshCliToken(pair.refresh_token);
    expect({ status: rotated.status }).toStrictEqual({ status: 200 });
    const next = cliTokenPairSchema.parse(rotated.body);
    expect(next.access_token).not.toBe(pair.access_token);
    expect(next.refresh_token).not.toBe(pair.refresh_token);
    await expect(builtInAuth.verifyCliAccessToken(next.access_token)).resolves.toBeDefined();

    const replay = await refreshCliToken(pair.refresh_token);
    expect({
      status: replay.status,
      error: deviceErrorSchema.parse(replay.body).error,
    }).toStrictEqual({ status: 400, error: 'invalid_grant' });

    await expect(builtInAuth.verifyCliAccessToken(next.access_token)).rejects.toMatchObject({
      status: 401,
      code: 'ORG_CLI_TOKEN_INVALID',
    });
    const newest = await refreshCliToken(next.refresh_token);
    expect(deviceErrorSchema.parse(newest.body).error).toBe('invalid_grant');

    const state = await db.execute<{ kind: string; used: boolean; revoked: boolean }>(sql`
      SELECT kind, used_at IS NOT NULL AS used, revoked_at IS NOT NULL AS revoked
      FROM auth.cli_token WHERE user_id = ${user.user.id} ORDER BY created_at, kind
    `);
    expect(state.rows.map(({ kind, revoked }) => ({ kind, revoked }))).toStrictEqual([
      { kind: 'access', revoked: true },
      { kind: 'refresh', revoked: true },
      { kind: 'access', revoked: true },
      { kind: 'refresh', revoked: true },
    ]);
    // Only the replayed refresh token was consumed; revocation covers the family.
    expect(state.rows.filter((row) => row.kind === 'refresh').map((row) => row.used)).toStrictEqual(
      [true, false],
    );
  },
);

test.skipIf(!dbUrl)('two concurrent rotations issue one pair and revoke the family', async () => {
  const { builtInAuth } = fixture();
  const { pair } = await approvedCliPair('concurrent');

  const [first, second] = await Promise.all([
    refreshCliToken(pair.refresh_token),
    refreshCliToken(pair.refresh_token),
  ]);
  const winner = [first, second].find((response) => response.status === 200);
  const loser = [first, second].find((response) => response.status !== 200);
  expect(winner?.status).toStrictEqual(200);
  expect({
    status: loser?.status,
    error: deviceErrorSchema.parse(loser?.body).error,
  }).toStrictEqual({ status: 400, error: 'invalid_grant' });

  const issued = cliTokenPairSchema.parse(winner?.body);
  await expect(builtInAuth.verifyCliAccessToken(issued.access_token)).rejects.toMatchObject({
    status: 401,
    code: 'ORG_CLI_TOKEN_INVALID',
  });
  const after = await refreshCliToken(issued.refresh_token);
  expect(deviceErrorSchema.parse(after.body).error).toBe('invalid_grant');
});

test.skipIf(!dbUrl)('access and refresh tokens are not interchangeable', async () => {
  const { builtInAuth } = fixture();
  const { pair } = await approvedCliPair('kind');

  const rotated = await refreshCliToken(pair.access_token);
  expect({
    status: rotated.status,
    error: deviceErrorSchema.parse(rotated.body).error,
  }).toStrictEqual({ status: 400, error: 'invalid_grant' });
  await expect(builtInAuth.verifyCliAccessToken(pair.refresh_token)).rejects.toMatchObject({
    status: 401,
    code: 'ORG_CLI_TOKEN_INVALID',
  });
});

test.skipIf(!dbUrl)('an expired refresh token is refused', async () => {
  const { db } = fixture();
  const { user, pair } = await approvedCliPair('expired-refresh');
  await db.execute(
    sql`UPDATE auth.cli_token SET expires_at = now() - interval '1 second' WHERE user_id = ${user.user.id} AND kind = 'refresh'`,
  );
  const rotated = await refreshCliToken(pair.refresh_token);
  expect({
    status: rotated.status,
    error: deviceErrorSchema.parse(rotated.body).error,
  }).toStrictEqual({ status: 400, error: 'invalid_grant' });
});

test.skipIf(!dbUrl)('approving and denying require a signed-in user', async () => {
  const code = await requestDeviceCode();
  const approve = await post('cli/device/approve', {
    userCode: code.user_code,
    organizationId: uuid(),
  });
  const deny = await post('cli/device/deny', { userCode: code.user_code });
  expect({ approve: approve.status, deny: deny.status }).toStrictEqual({
    approve: 401,
    deny: 401,
  });
});

test.skipIf(!dbUrl)(
  'a membership removed before the exchange refuses without consuming the code',
  async () => {
    const { db, builtInAuth } = fixture();
    const user = await signUp('cli-pre-exchange');
    const organization = await createOrganizationFor(
      user.user.id,
      `Found231a Pre Exchange ${suffix}`,
      `found231a-pre-exchange-${suffix}`,
    );
    const code = await requestDeviceCode();
    const approved = await approveDevice(code.user_code, organization.id, user.token);
    expect({ status: approved.status }).toStrictEqual({ status: 200 });

    await withoutOwnerGuard(
      sql`DELETE FROM auth.member WHERE user_id = ${user.user.id} AND organization_id = ${organization.id}`,
    );
    const refused = await pollDeviceToken(code.device_code);
    expect({
      status: refused.status,
      error: deviceErrorSchema.parse(refused.body).error,
    }).toStrictEqual({ status: 400, error: 'access_denied' });

    // The refusal happened before the claim, so restoring the membership lets
    // the same code through.
    await db.execute(
      sql`INSERT INTO auth.member (id, organization_id, user_id, role, created_at) VALUES (${uuid()}, ${organization.id}, ${user.user.id}, 'owner', now())`,
    );
    await db.execute(
      sql`UPDATE auth.device_code SET last_polled_at = now() - interval '10 seconds' WHERE device_code = ${code.device_code}`,
    );
    const polled = await pollDeviceToken(code.device_code);
    expect({ status: polled.status }).toStrictEqual({ status: 200 });
    const pair = cliTokenPairSchema.parse(polled.body);
    await expect(builtInAuth.verifyCliAccessToken(pair.access_token)).resolves.toStrictEqual({
      actor: { kind: 'user', id: user.user.id },
      org_id: organization.id,
      organization_name: organization.name,
      oauth_role: 'org:admin',
      member_role: 'owner',
    });
  },
);

test.skipIf(!dbUrl)(
  'replaying an older refresh token while rotating the current one never fails with a server error',
  async () => {
    const { builtInAuth } = fixture();
    const { pair } = await approvedCliPair('older-replay');
    const rotated = await refreshCliToken(pair.refresh_token);
    expect({ status: rotated.status }).toStrictEqual({ status: 200 });
    const current = cliTokenPairSchema.parse(rotated.body);

    const responses = await Promise.all([
      refreshCliToken(pair.refresh_token),
      refreshCliToken(current.refresh_token),
    ]);
    // The replay may win the family lock, so the current token can be refused
    // too; the invariants are no server error and no surviving pair.
    const statuses = responses.map((response) => response.status);
    expect(statuses.every((status) => status === 200 || status === 400)).toBe(true);
    expect(statuses.filter((status) => status === 200).length).toBeLessThanOrEqual(1);
    // The replay is always refused, whichever side won the family lock.
    expect(responses[0].status).toStrictEqual(400);
    for (const response of responses) {
      if (response.status === 200) {
        const issued = cliTokenPairSchema.parse(response.body);
        await expect(builtInAuth.verifyCliAccessToken(issued.access_token)).rejects.toMatchObject({
          status: 401,
          code: 'ORG_CLI_TOKEN_INVALID',
        });
      }
    }
  },
);

test.skipIf(!dbUrl)('eight concurrent rotations of one token issue exactly one pair', async () => {
  const { pair } = await approvedCliPair('burst');
  const responses = await Promise.all(
    Array.from({ length: 8 }, () => refreshCliToken(pair.refresh_token)),
  );
  expect(responses.map((response) => response.status).sort()).toStrictEqual([
    200, 400, 400, 400, 400, 400, 400, 400,
  ]);
  const { builtInAuth } = fixture();
  const winner = responses.find((response) => response.status === 200);
  const issued = cliTokenPairSchema.parse(winner?.body);
  // The other seven see the reused token and revoke the family.
  await expect(builtInAuth.verifyCliAccessToken(issued.access_token)).rejects.toMatchObject({
    status: 401,
    code: 'ORG_CLI_TOKEN_INVALID',
  });
});

test.skipIf(!dbUrl)('a removed membership stops verifying the CLI token', async () => {
  const { builtInAuth } = fixture();
  const { user, organization, pair } = await approvedCliPair('removed');
  await createOrganizationFor(
    user.user.id,
    `Found231a Removed Two ${suffix}`,
    `found231a-removed-two-${suffix}`,
  );
  await expect(builtInAuth.verifyCliAccessToken(pair.access_token)).resolves.toStrictEqual({
    actor: { kind: 'user', id: user.user.id },
    org_id: organization.id,
    organization_name: organization.name,
    oauth_role: 'org:admin',
    member_role: 'owner',
  });
  await withoutOwnerGuard(
    sql`DELETE FROM auth.member WHERE user_id = ${user.user.id} AND organization_id = ${organization.id}`,
  );
  await expect(builtInAuth.verifyCliAccessToken(pair.access_token)).rejects.toMatchObject({
    status: 403,
    code: 'ORG_MEMBERSHIP_REQUIRED',
  });
});

test.skipIf(!dbUrl)('logout revokes the family', async () => {
  const { builtInAuth } = fixture();
  const { pair } = await approvedCliPair('logout');
  const loggedOut = await post('cli/logout', { refresh_token: pair.refresh_token });
  expect({ status: loggedOut.status, body: loggedOut.body }).toStrictEqual({
    status: 200,
    body: { success: true },
  });
  await expect(builtInAuth.verifyCliAccessToken(pair.access_token)).rejects.toMatchObject({
    status: 401,
    code: 'ORG_CLI_TOKEN_INVALID',
  });
  const rotated = await refreshCliToken(pair.refresh_token);
  expect(deviceErrorSchema.parse(rotated.body).error).toBe('invalid_grant');
});

test.skipIf(!dbUrl)('a password reset ends the user CLI logins too', async () => {
  const { builtInAuth } = fixture();
  const { user, pair } = await approvedCliPair('reset');
  const reset = adminOutput(
    adminResetOutputSchema,
    await runAuthAdmin(['reset-link', '--email', user.user.email], adminEnv()),
  );
  const applied = await resetPasswordWith(tokenFromLink(reset.resetUrl), 'reset-ends-cli-logins');
  expect({ status: applied.status }).toStrictEqual({ status: 200 });

  await expect(builtInAuth.verifyCliAccessToken(pair.access_token)).rejects.toMatchObject({
    status: 401,
    code: 'ORG_CLI_TOKEN_INVALID',
  });
  const refreshed = await refreshCliToken(pair.refresh_token);
  expect({
    status: refreshed.status,
    error: deviceErrorSchema.parse(refreshed.body).error,
  }).toStrictEqual({
    status: 400,
    error: 'invalid_grant',
  });
});
