import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import {
  adminResetOutputSchema,
  cliTokenPairSchema,
  deviceErrorSchema,
  pageDeviceStatusSchema,
  pageOrganizationListSchema,
} from './built-in-auth.schema.ts';
import { buildServers } from '../../apps/api/src/server.ts';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import { unusedBuiltIn } from '../../apps/api/src/auth/built-in/unused.fixture.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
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
  pageRequest,
  signInForPage,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

/** The page claims with GET /device; the plugin limits that path to 5 per code lifetime. */
const claimForPage = async (userCode: string, cookie: string) => {
  await resetRateLimits();
  return pageRequest(`/api/auth/device?user_code=${encodeURIComponent(userCode)}`, { cookie });
};

test.skipIf(!dbUrl)(
  'a password reset voids an approved device code not yet exchanged',
  async () => {
    const user = await signUp('cli-reset-code');
    const organization = await createOrganizationFor(
      user.user.id,
      `Found231a reset code ${suffix}`,
      `found231a-reset-code-${suffix}`,
    );
    const code = await requestDeviceCode();
    const approved = await approveDevice(code.user_code, organization.id, user.token);
    expect({ status: approved.status }).toStrictEqual({ status: 200 });
    const reset = adminOutput(
      adminResetOutputSchema,
      await runAuthAdmin(['reset-link', '--email', user.user.email], adminEnv()),
    );
    const applied = await resetPasswordWith(
      tokenFromLink(reset.resetUrl),
      'reset-voids-device-code',
    );
    expect({ status: applied.status }).toStrictEqual({ status: 200 });

    const polled = await pollDeviceToken(code.device_code);
    expect({
      status: polled.status,
      error: deviceErrorSchema.parse(polled.body).error,
    }).toStrictEqual({
      status: 400,
      error: 'invalid_grant',
    });
  },
);

test.skipIf(!dbUrl)('device approval shares the user-code guess limit', async () => {
  const user = await signUp('cli-guess');
  const organization = await createOrganizationFor(
    user.user.id,
    `Found231a guess ${suffix}`,
    `found231a-guess-${suffix}`,
  );
  await requestDeviceCode();
  const statuses: number[] = [];
  for (let attempt = 0; attempt < 6; attempt++) {
    statuses.push(
      (await approveDevice(`WRONG${String(attempt)}XX`, organization.id, user.token)).status,
    );
  }
  expect(statuses).toStrictEqual([400, 400, 400, 400, 400, 429]);
});

test.skipIf(!dbUrl)('a device code request cannot name the user', async () => {
  await resetRateLimits();
  const response = await post('device/code', { client_id: CLI_CLIENT, user_id: 'someone' });
  expect({ status: response.status, body: response.body }).toStrictEqual({
    status: 400,
    body: { error: 'invalid_request', error_description: 'user_id is not accepted' },
  });
});

test.skipIf(!dbUrl)('the page calls complete a device grant end to end', async () => {
  const { builtInAuth } = fixture();
  const user = await signUp('device-page');
  const organization = await createOrganizationFor(
    user.user.id,
    `Found230e ${suffix}`,
    `found230e-${suffix}`,
  );
  const code = await requestDeviceCode();
  const cookie = await signInForPage(user.user.email);

  const claimed = await claimForPage(code.user_code, cookie);
  expect({
    status: claimed.status,
    body: pageDeviceStatusSchema.parse(claimed.body),
  }).toStrictEqual({
    status: 200,
    body: { user_code: code.user_code, status: 'pending', client_id: CLI_CLIENT, scope: null },
  });

  const listed = await pageRequest('/api/auth/organization/list', { cookie });
  expect({ status: listed.status }).toStrictEqual({ status: 200 });
  expect(
    pageOrganizationListSchema.parse(listed.body).map(({ id, name }) => ({ id, name })),
  ).toStrictEqual([{ id: organization.id, name: organization.name }]);

  await resetRateLimits();
  const approved = await pageRequest('/api/auth/cli/device/approve', {
    method: 'POST',
    cookie,
    body: { userCode: code.user_code, organizationId: organization.id },
  });
  expect({ status: approved.status, body: approved.body }).toStrictEqual({
    status: 200,
    body: { user_code: code.user_code, status: 'approved', organization_id: organization.id },
  });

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
});

test.skipIf(!dbUrl)('the page flow refuses an approval with a foreign origin', async () => {
  const user = await signUp('device-page-origin');
  const organization = await createOrganizationFor(
    user.user.id,
    `Found230e Origin ${suffix}`,
    `found230e-origin-${suffix}`,
  );
  const code = await requestDeviceCode();
  const cookie = await signInForPage(user.user.email);
  await claimForPage(code.user_code, cookie);

  await resetRateLimits();
  const refused = await fetch(`${origin}/api/auth/cli/device/approve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie, origin: 'https://evil.example' },
    body: JSON.stringify({ userCode: code.user_code, organizationId: organization.id }),
  });
  expect({ status: refused.status, body: await refused.json() }).toStrictEqual({
    status: 403,
    body: { message: 'Invalid origin', code: 'INVALID_ORIGIN' },
  });
  const polled = await pollDeviceToken(code.device_code);
  expect({
    status: polled.status,
    error: deviceErrorSchema.parse(polled.body).error,
  }).toStrictEqual({ status: 400, error: 'authorization_pending' });
});

test.skipIf(!dbUrl)('the page calls can deny a claimed code', async () => {
  const user = await signUp('device-page-deny');
  const code = await requestDeviceCode();
  const cookie = await signInForPage(user.user.email);
  await claimForPage(code.user_code, cookie);

  await resetRateLimits();
  const denied = await pageRequest('/api/auth/cli/device/deny', {
    method: 'POST',
    cookie,
    body: { userCode: code.user_code },
  });
  expect({ status: denied.status, body: denied.body }).toStrictEqual({
    status: 200,
    body: { user_code: code.user_code, status: 'denied' },
  });
  const polled = await pollDeviceToken(code.device_code);
  expect({
    status: polled.status,
    error: deviceErrorSchema.parse(polled.body).error,
  }).toStrictEqual({ status: 400, error: 'access_denied' });
});

test.skipIf(!dbUrl)(
  'the page flow sees ORG_NOT_SELECTED for a user with no membership',
  async () => {
    const user = await signUp('device-page-no-org');
    const code = await requestDeviceCode();
    const cookie = await signInForPage(user.user.email);
    expect({ status: (await claimForPage(code.user_code, cookie)).status }).toStrictEqual({
      status: 200,
    });

    const listed = await pageRequest('/api/auth/organization/list', { cookie });
    expect({ status: listed.status, body: listed.body }).toStrictEqual({ status: 200, body: [] });

    await resetRateLimits();
    const approved = await pageRequest('/api/auth/cli/device/approve', {
      method: 'POST',
      cookie,
      body: { userCode: code.user_code, organizationId: uuid() },
    });
    expect({ status: approved.status, body: approved.body }).toStrictEqual({
      status: 403,
      body: {
        error: 'ORG_NOT_SELECTED',
        error_description:
          'You are not a member of any organization. Ask an admin for an invitation.',
      },
    });
  },
);

test.skipIf(!dbUrl)(
  'the page claim distinguishes an unknown code from an expired one',
  async () => {
    const { db } = fixture();
    const user = await signUp('device-page-codes');
    const cookie = await signInForPage(user.user.email);
    const unknown = await claimForPage('ZZZZZZZZ', cookie);
    expect({ status: unknown.status, body: unknown.body }).toStrictEqual({
      status: 400,
      body: { error: 'invalid_request', error_description: 'Invalid user code' },
    });

    const code = await requestDeviceCode();
    await db.execute(
      sql`UPDATE auth.device_code SET expires_at = now() - interval '1 minute' WHERE device_code = ${code.device_code}`,
    );
    const expired = await claimForPage(code.user_code, cookie);
    expect({ status: expired.status, body: expired.body }).toStrictEqual({
      status: 400,
      body: { error: 'expired_token', error_description: 'User code has expired' },
    });
  },
);

test.skipIf(!dbUrl)('the device page route does not log the user code', async () => {
  const { runtime } = fixture();
  const lines: string[] = [];
  const logged = await buildServers({
    ...unusedBuiltIn,
    pool: runtime,
    logger: {
      level: 'info',
      stream: {
        write: (line: string) => {
          lines.push(line);
        },
      },
    },
    builtInAuth: { handler: () => Promise.resolve(new Response('{}')) },
  });
  try {
    const marker = `ZZLOGSECRET${suffix}`;
    const response = await logged.publicApi.inject({
      method: 'GET',
      url: `/device?user_code=${marker}`,
    });
    expect({ status: response.statusCode }).toStrictEqual({ status: 200 });
    await logged.publicApi.inject({
      method: 'GET',
      url: `/api/auth/device?user_code=${marker}`,
    });
    const logs = lines.join('\n');
    expect(logs).toContain('/device');
    expect(logs).toContain('/api/auth/*');
    expect(logs).not.toContain(marker);
  } finally {
    await logged.publicApi.close();
    await logged.privateApi.close();
    await logged.telemetry.shutdown();
  }
});
