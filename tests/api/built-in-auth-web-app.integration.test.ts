import { afterAll, expect, test } from 'vitest';
import { v4 as uuid } from 'uuid';
import { accountIdentitySchema, apiErrorResponseSchema } from '@malm/contracts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { startFakeSmtp } from '../support/fake-smtp.fixture.ts';
import { createMailer } from '../../apps/api/src/auth/built-in/mail.ts';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import { adminInviteOutputSchema, invitationResponseSchema } from './built-in-auth.schema.ts';
import { builtInDeviceCodeSchema } from '../../apps/cli/src/api-client/device-login.schema.ts';
import {
  useBuiltInAuthServer,
  fixture,
  baseUrl,
  webAppOrigin,
  webAppPreviewDomain,
  origin,
  suffix,
  post,
  cookieHeader,
  resetRateLimits,
  signUpAs,
  createOrganizationFor,
  adminEnv,
  adminOutput,
  CLI_CLIENT,
} from './built-in-auth.fixture.ts';

const smtp = await startFakeSmtp();
useBuiltInAuthServer({
  webApp: true,
  mail: createMailer(smtp.settings, () => undefined, { rejectUnauthorized: false }),
});
afterAll(() => smtp.close());

/** A user in their own organization, signed in the way the web app does: from its own origin. */
const webAppUser = async (label: string) => {
  const user = await signUpAs(`web-app-${label}-${suffix}@example.test`, label);
  const organization = await createOrganizationFor(
    user.user.id,
    `Found230 Web ${label} ${suffix}`,
    `found230-web-${label}-${suffix}`,
  );
  await resetRateLimits();
  const signedIn = await post(
    'sign-in/email',
    { email: user.user.email, password: 'correct horse battery staple' },
    { origin: webAppOrigin },
  );
  expect({ status: signedIn.status }).toStrictEqual({ status: 200 });
  return { organization, cookies: signedIn.cookies, cookie: cookieHeader(signedIn.cookies) };
};

const request = (
  path: string,
  options: { method?: string; cookie?: string; origin?: string; authorization?: string } = {},
) =>
  fetch(`${origin}${path}`, {
    method: options.method ?? 'GET',
    headers: {
      ...(options.cookie ? { cookie: options.cookie } : {}),
      ...(options.origin ? { origin: options.origin } : {}),
      ...(options.authorization ? { authorization: options.authorization } : {}),
    },
  });

const errorCode = async (response: Response) =>
  apiErrorResponseSchema.parse(await response.json()).error.code;

test.skipIf(!dbUrl)(
  'the web app signs in from its origin and the cookie stays on the API host',
  async () => {
    const { cookies } = await webAppUser('cookie');
    expect(cookies.some((cookie) => cookie.includes('Domain='))).toBe(false);
    await resetRateLimits();
    const foreign = await post(
      'sign-in/email',
      { email: `nobody-${suffix}@example.test`, password: 'x' },
      { origin: 'https://evil.example' },
    );
    expect({ status: foreign.status }).toStrictEqual({ status: 403 });
  },
);

test.skipIf(!dbUrl)(
  'a member session lists executions on /v1 and CORS names only the web app',
  async () => {
    const { organization, cookie } = await webAppUser('list');
    const path = `/v1/orgs/${organization.id}/executions`;
    const response = await request(path, { cookie, origin: webAppOrigin });
    expect({
      status: response.status,
      allowOrigin: response.headers.get('access-control-allow-origin'),
      credentials: response.headers.get('access-control-allow-credentials'),
      vary: response.headers.get('vary'),
    }).toStrictEqual({
      status: 200,
      allowOrigin: webAppOrigin,
      credentials: 'true',
      vary: 'Origin',
    });
    // The API's own origin, where a same-origin read sends no Origin at all, and any other one.
    for (const refused of [undefined, baseUrl, 'https://evil.example']) {
      const other = await request(path, { cookie, ...(refused ? { origin: refused } : {}) });
      expect({
        status: other.status,
        code: await errorCode(other),
        allowOrigin: other.headers.get('access-control-allow-origin'),
      }).toStrictEqual({ status: 403, code: 'ORIGIN_NOT_ALLOWED', allowOrigin: null });
    }
  },
);

test.skipIf(!dbUrl)('a session request that changes data needs the web app origin', async () => {
  const { organization, cookie } = await webAppUser('csrf');
  const cancel = `/v1/orgs/${organization.id}/executions/${uuid()}/cancel`;
  for (const refused of [
    undefined,
    'https://evil.example',
    'https://app.example.test.evil.example',
    baseUrl,
  ]) {
    const response = await request(cancel, {
      method: 'POST',
      cookie,
      ...(refused ? { origin: refused } : {}),
    });
    expect({ status: response.status, code: await errorCode(response) }).toStrictEqual({
      status: 403,
      code: 'ORIGIN_NOT_ALLOWED',
    });
  }
  // The web app passes authentication and reaches the route, which finds no such execution.
  const response = await request(cancel, { method: 'POST', cookie, origin: webAppOrigin });
  expect({ status: response.status, code: await errorCode(response) }).toStrictEqual({
    status: 404,
    code: 'NOT_FOUND',
  });
});

test.skipIf(!dbUrl)('a session reaches only the organizations its user belongs to', async () => {
  const member = await webAppUser('member');
  const outsider = await webAppUser('outsider');
  const response = await request(`/v1/orgs/${member.organization.id}/executions`, {
    cookie: outsider.cookie,
    origin: webAppOrigin,
  });
  expect({ status: response.status, code: await errorCode(response) }).toStrictEqual({
    status: 403,
    code: 'ORG_MEMBERSHIP_REQUIRED',
  });
});

test.skipIf(!dbUrl)(
  '/v1/me answers for the active organization, or says to choose one',
  async () => {
    const { organization, cookie } = await webAppUser('me');
    const none = await request('/v1/me', { cookie, origin: webAppOrigin });
    expect({ status: none.status, code: await errorCode(none) }).toStrictEqual({
      status: 403,
      code: 'ORG_NOT_SELECTED',
    });
    const selected = await fetch(`${origin}/api/auth/organization/set-active`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: webAppOrigin, cookie },
      body: JSON.stringify({ organizationId: organization.id }),
    });
    expect({ status: selected.status }).toStrictEqual({ status: 200 });
    // set-active may refresh a session cookie: keep the old ones, let the new ones win.
    const jar = new Map(
      [cookie, cookieHeader(selected.headers.getSetCookie())]
        .flatMap((header) => header.split('; '))
        .filter(Boolean)
        .map((pair) => [pair.split('=')[0], pair] as const),
    );
    const fresh = [...jar.values()].join('; ');
    const me = await request('/v1/me', { cookie: fresh, origin: webAppOrigin });
    const identity = accountIdentitySchema.parse(await me.json());
    expect({
      status: me.status,
      actor: identity.actor.kind,
      role: identity.role,
      member_role: identity.member_role,
    }).toStrictEqual({
      status: 200,
      actor: 'user',
      role: 'org:admin',
      member_role: 'owner',
    });
  },
);

test.skipIf(!dbUrl)(
  'an Authorization header keeps the bearer path and ignores the cookie',
  async () => {
    const { organization, cookie } = await webAppUser('bearer');
    const response = await request(`/v1/orgs/${organization.id}/executions`, {
      cookie,
      authorization: 'Bearer malm_not-a-key',
    });
    expect({ status: response.status }).toStrictEqual({ status: 401 });
  },
);

test.skipIf(!dbUrl)(
  'a preflight from the web app is answered; any other origin gets no CORS header',
  async () => {
    const { organization } = await webAppUser('preflight');
    const path = `/v1/orgs/${organization.id}/executions`;
    const allowed = await fetch(`${origin}${path}`, {
      method: 'OPTIONS',
      headers: { origin: webAppOrigin, 'access-control-request-method': 'POST' },
    });
    expect({
      status: allowed.status,
      allowOrigin: allowed.headers.get('access-control-allow-origin'),
      credentials: allowed.headers.get('access-control-allow-credentials'),
      methods: allowed.headers.get('access-control-allow-methods'),
    }).toStrictEqual({
      status: 204,
      allowOrigin: webAppOrigin,
      credentials: 'true',
      methods: 'GET, POST, PUT, PATCH, DELETE',
    });
    const refused = await fetch(`${origin}${path}`, {
      method: 'OPTIONS',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    expect(refused.headers.get('access-control-allow-origin')).toBeNull();
  },
);

test.skipIf(!dbUrl)(
  'a web app preview signs in and reads /v1; a lookalike origin cannot',
  async () => {
    const { organization } = await webAppUser('preview');
    await resetRateLimits();
    const attempt = (from: string) =>
      post(
        'sign-in/email',
        {
          email: `web-app-preview-${suffix}@example.test`,
          password: 'correct horse battery staple',
        },
        { origin: from },
      );
    const preview = `https://my-branch.${webAppPreviewDomain}`;
    const signedIn = await attempt(preview);
    const list = await request(`/v1/orgs/${organization.id}/executions`, {
      cookie: cookieHeader(signedIn.cookies),
      origin: preview,
    });
    const lookalike = await attempt(`https://my-branch.${webAppPreviewDomain}.evil.example`);
    expect({
      signIn: signedIn.status,
      list: list.status,
      allowOrigin: list.headers.get('access-control-allow-origin'),
      lookalike: lookalike.status,
    }).toStrictEqual({ signIn: 200, list: 200, allowOrigin: preview, lookalike: 403 });
  },
);

test.skipIf(!dbUrl)('a report sign-in goes to the web app origin and returns to the report', () => {
  const report = `${baseUrl}/v1/orgs/org_1/evaluations/e/executions/x/reports/r`;
  const signIn = new URL(fixture().builtInAuth.browserSession().signInUrl(report));
  expect({
    origin: signIn.origin,
    path: signIn.pathname,
    redirect: signIn.searchParams.get('redirect'),
  }).toStrictEqual({
    origin: webAppOrigin,
    path: '/sign-in',
    redirect: report,
  });
});

test.skipIf(!dbUrl)('the API does not serve the app, and its own pages link to it', async () => {
  for (const path of ['/', '/evaluations', '/sign-in', '/device']) {
    expect({ path, status: (await request(path)).status }).toStrictEqual({ path, status: 404 });
  }
  const members = await (await request('/members')).text();
  expect(members).toContain(`<a href="${webAppOrigin}/sign-in">`);
  expect(members).toContain(`var appOrigin = "${webAppOrigin}";`);
  const old = await fetch(`${origin}/reset-password?token=sent-before`, { redirect: 'manual' });
  expect({
    status: old.status,
    location: old.headers.get('location'),
    cacheControl: old.headers.get('cache-control'),
    referrerPolicy: old.headers.get('referrer-policy'),
  }).toStrictEqual({
    status: 302,
    location: `${webAppOrigin}/reset-password?token=sent-before`,
    cacheControl: 'no-store',
    referrerPolicy: 'no-referrer',
  });
});

test.skipIf(!dbUrl)('`malm login` opens the device page of the web app', async () => {
  const started = await post('device/code', { client_id: CLI_CLIENT }, { origin: baseUrl });
  const code = builtInDeviceCodeSchema.parse(started.body);
  expect({
    uri: code.verification_uri,
    complete: code.verification_uri_complete,
  }).toStrictEqual({
    uri: `${webAppOrigin}/device`,
    complete: `${webAppOrigin}/device?user_code=${code.user_code}`,
  });
});

test.skipIf(!dbUrl)('the web app signs out from its own origin', async () => {
  const { organization, cookie } = await webAppUser('sign-out');
  const signedOut = await fetch(`${origin}/api/auth/sign-out`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: webAppOrigin, cookie },
    body: '{}',
  });
  expect({ status: signedOut.status }).toStrictEqual({ status: 200 });
  const after = await request(`/v1/orgs/${organization.id}/executions`, {
    cookie,
    origin: webAppOrigin,
  });
  expect({ status: after.status }).toStrictEqual({ status: 401 });
});

test.skipIf(!dbUrl)('invitation links open the web app, emailed or from the operator', async () => {
  const { organization, cookie } = await webAppUser('invite');
  const invited = `web-app-invited-${suffix}@example.test`;
  smtp.received.length = 0;
  const response = await fetch(`${origin}/api/auth/organization/invite-member`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: webAppOrigin, cookie },
    body: JSON.stringify({ email: invited, role: 'member', organizationId: organization.id }),
  });
  expect({ status: response.status }).toStrictEqual({ status: 200 });
  expect(smtp.received[0]?.text).toContain(`${webAppOrigin}/accept-invitation?id=`);

  const output = adminOutput(
    adminInviteOutputSchema,
    await runAuthAdmin(
      ['invite', '--org', organization.id, '--email', invited, '--role', 'member'],
      {
        ...adminEnv(),
        WEB_APP_ORIGIN: webAppOrigin,
      },
    ),
  );
  expect(output.acceptUrl.startsWith(`${webAppOrigin}/accept-invitation?id=`)).toBe(true);
});

test.skipIf(!dbUrl)('a member session reads but cannot change secrets or sandbox', async () => {
  const { organization, cookie } = await webAppUser('secrets-owner');
  const email = `web-app-secrets-member-${suffix}@example.test`;
  const invited = await fetch(`${origin}/api/auth/organization/invite-member`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: webAppOrigin, cookie },
    body: JSON.stringify({ email, role: 'member', organizationId: organization.id }),
  });
  const member = await signUpAs(email, 'secrets-member');
  const accepted = await post(
    'organization/accept-invitation',
    { invitationId: invitationResponseSchema.parse(await invited.json()).id },
    { token: member.token },
  );
  expect({ status: accepted.status }).toStrictEqual({ status: 200 });
  await resetRateLimits();
  const signedIn = await post(
    'sign-in/email',
    { email, password: 'correct horse battery staple' },
    { origin: webAppOrigin },
  );
  const memberCookie = cookieHeader(signedIn.cookies);
  const secrets = `/v1/orgs/${organization.id}/secrets`;
  const listed = await request(secrets, { cookie: memberCookie, origin: webAppOrigin });
  expect({ status: listed.status }).toStrictEqual({ status: 200 });
  const sandbox = `/v1/orgs/${organization.id}/sandbox`;
  const read = await request(sandbox, { cookie: memberCookie, origin: webAppOrigin });
  expect({ status: read.status }).toStrictEqual({ status: 200 });
  for (const [method, path, body] of [
    ['PUT', sandbox, { provider: 'docker' }],
    [
      'POST',
      secrets,
      {
        name: 'member-token',
        use: 'trial',
        auth: { type: 'static' },
        destinations: ['https://api.example.com'],
        value: 'synthetic',
      },
    ],
    ['PUT', `${secrets}/${uuid()}`, { expected_revision: 1, value: 'synthetic' }],
    ['DELETE', `${secrets}/${uuid()}`, { expected_revision: 1 }],
  ] as const) {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        origin: webAppOrigin,
        cookie: memberCookie,
      },
      body: JSON.stringify(body),
    });
    expect({ method, status: response.status, code: await errorCode(response) }).toStrictEqual({
      method,
      status: 403,
      code: 'ORG_ADMIN_REQUIRED',
    });
  }
});
