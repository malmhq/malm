import { expect, test } from 'vitest';
import { v4 as uuid } from 'uuid';
import { accountIdentitySchema, apiErrorResponseSchema } from '@malm/contracts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  fixture,
  baseUrl,
  webAppOrigin,
  origin,
  suffix,
  post,
  cookieHeader,
  resetRateLimits,
  signUpAs,
  createOrganizationFor,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer({ webApp: true });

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
    const other = await request(path, { cookie, origin: 'https://evil.example' });
    expect({
      status: other.status,
      allowOrigin: other.headers.get('access-control-allow-origin'),
    }).toStrictEqual({ status: 200, allowOrigin: null });
  },
);

test.skipIf(!dbUrl)(
  'a session request that changes data needs the web app or API origin',
  async () => {
    const { organization, cookie } = await webAppUser('csrf');
    const cancel = `/v1/orgs/${organization.id}/executions/${uuid()}/cancel`;
    for (const refused of [
      undefined,
      'https://evil.example',
      'https://app.example.test.evil.example',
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
    // Trusted origins pass authentication and reach the route, which finds no such execution.
    for (const trusted of [webAppOrigin, baseUrl]) {
      const response = await request(cancel, { method: 'POST', cookie, origin: trusted });
      expect({ status: response.status, code: await errorCode(response) }).toStrictEqual({
        status: 404,
        code: 'NOT_FOUND',
      });
    }
  },
);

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
