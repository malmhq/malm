import { afterAll, beforeAll, expect, test } from 'vitest';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { organizationResponseSchema, socialStartSchema } from './built-in-auth.schema.ts';
import {
  baseUrl,
  cliPairFor,
  cookieHeader,
  createOrganizationFor,
  fixture,
  inviteWithOperator,
  origin,
  pageRequest,
  resetRateLimits,
  requestDeviceCode,
  roleUrl,
  secret,
  signUpAs,
  suffix,
  url,
  useBuiltInAuthServer,
} from './built-in-auth.fixture.ts';
import { createBuiltInAuth } from '../../apps/api/src/auth/built-in/index.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';

const apps = {
  google: { clientId: 'google-id', clientSecret: 'google-secret' },
  github: { clientId: 'github-id', clientSecret: 'github-secret' },
};

useBuiltInAuthServer({ social: apps, signUpOpen: true });

/** The fake Google and GitHub: the provider hosts answer from here, so no request leaves the machine. */
let profile = { email: '', verified: true, name: 'Pat Person' };
const realFetch = globalThis.fetch;
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

beforeAll(() => {
  globalThis.fetch = (input, init) => {
    const target =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (target.startsWith('https://oauth2.googleapis.com/token')) {
      const claims = {
        sub: `google-${profile.email}`,
        email: profile.email,
        email_verified: profile.verified,
        name: profile.name,
      };
      return Promise.resolve(
        Response.json({
          access_token: 'google-access',
          token_type: 'Bearer',
          expires_in: 3600,
          id_token: `${encode({ alg: 'none' })}.${encode(claims)}.signature`,
        }),
      );
    }
    if (target.startsWith('https://github.com/login/oauth/access_token')) {
      return Promise.resolve(
        Response.json({ access_token: 'github-access', token_type: 'bearer', scope: 'user:email' }),
      );
    }
    if (target.startsWith('https://api.github.com/user/emails')) {
      return Promise.resolve(
        Response.json([
          { email: profile.email, primary: true, verified: profile.verified, visibility: null },
        ]),
      );
    }
    if (target.startsWith('https://api.github.com/user')) {
      return Promise.resolve(
        Response.json({
          id: Number.parseInt(
            createHash('sha256').update(profile.email).digest('hex').slice(0, 8),
            16,
          ),
          login: 'pat',
          name: profile.name,
          email: null,
          avatar_url: '',
        }),
      );
    }
    return realFetch(input, init);
  };
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

type Provider = 'google' | 'github';

/** Starts a provider sign-in the way the page does, then plays the provider's redirect back. */
const signInWith = async (
  provider: Provider,
  who: { email: string; verified?: boolean },
  options: { callbackURL?: string; errorCallbackURL?: string } = {},
) => {
  profile = { verified: true, name: 'Pat Person', ...who };
  await resetRateLimits();
  const start = await fetch(`${origin}/api/auth/sign-in/social`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: baseUrl },
    body: JSON.stringify({
      provider,
      callbackURL: '/members',
      errorCallbackURL: '/sign-in',
      ...options,
    }),
  });
  const state = new URL(socialStartSchema.parse(await start.json()).url).searchParams.get('state');
  const callback = await fetch(
    `${origin}/api/auth/callback/${provider}?code=fake-code&state=${state ?? ''}`,
    { redirect: 'manual', headers: { cookie: cookieHeader(start.headers.getSetCookie()) } },
  );
  const location = new URL(callback.headers.get('location') ?? '', baseUrl);
  return {
    status: callback.status,
    path: location.pathname + location.search,
    cookie: cookieHeader(callback.headers.getSetCookie()),
  };
};

const userRow = async (email: string) => {
  const { db } = fixture();
  const rows = await db.execute<{ id: string; email_verified: boolean }>(
    sql`SELECT id, email_verified FROM auth."user" WHERE email = ${email}`,
  );
  return rows.rows[0];
};

const countOf = async (query: ReturnType<typeof sql>) => {
  const { db } = fixture();
  const rows = await db.execute<{ count: number }>(query);
  return rows.rows[0]?.count;
};

test.skipIf(!dbUrl)('a verified Google or GitHub email signs a new person in', async () => {
  for (const provider of ['google', 'github'] as const) {
    const email = `social-new-${provider}-${suffix}@example.test`;
    const result = await signInWith(provider, { email }, { callbackURL: '/device?user_code=ABCD' });
    expect({ status: result.status, path: result.path }).toStrictEqual({
      status: 302,
      path: '/device?user_code=ABCD',
    });
    expect(result.cookie).toContain('better-auth.session_token');
    expect(await userRow(email)).toMatchObject({ email_verified: true });
  }
});

test.skipIf(!dbUrl)(
  'an email the provider has not verified is refused and creates nothing',
  async () => {
    const email = `social-unverified-${suffix}@example.test`;
    const result = await signInWith('github', { email, verified: false });
    expect(result.path).toMatch(/^\/sign-in\?error=PROVIDER_EMAIL_NOT_VERIFIED(&|$)/u);
    expect(result.cookie).not.toContain('session_token');
    expect(await userRow(email)).toBeUndefined();
  },
);

test.skipIf(!dbUrl)('an unverified provider email cannot open an existing account', async () => {
  const email = `social-unverified-existing-${suffix}@example.test`;
  const local = await signUpAs(email, 'unverified-existing');
  const result = await signInWith('google', { email, verified: false });
  expect(result.path).toMatch(/^\/sign-in\?error=account_not_linked(&|$)/u);
  expect(
    await countOf(
      sql`SELECT count(*)::int AS count FROM auth.account WHERE user_id = ${local.user.id} AND provider_id = 'credential'`,
    ),
  ).toBe(1);
});

test.skipIf(!dbUrl)(
  'the first provider sign-in on an unverified invited account removes its password and every login',
  async () => {
    const { builtInAuth } = fixture();
    const email = `social-takeover-${suffix}@example.test`;
    const attacker = await signUpAs(email, 'takeover');
    const organization = await createOrganizationFor(
      attacker.user.id,
      `Found230 Takeover ${suffix}`,
      `found230-takeover-${suffix}`,
    );
    const cli = await cliPairFor(attacker.token, organization.id);
    await fixture().db.execute(
      sql`INSERT INTO auth.verification (id, identifier, value, expires_at) VALUES (gen_random_uuid(), 'hashed-reset-token', ${attacker.user.id}, now() + interval '1 hour')`,
    );
    const before = await userRow(email);
    expect(before).toMatchObject({ email_verified: false });

    const result = await signInWith('google', { email });
    expect({ status: result.status, path: result.path }).toStrictEqual({
      status: 302,
      path: '/members',
    });

    const accounts = await fixture().db.execute<{ provider_id: string }>(
      sql`SELECT provider_id FROM auth.account WHERE user_id = ${attacker.user.id}`,
    );
    expect(accounts.rows).toStrictEqual([{ provider_id: 'google' }]);
    expect(await userRow(email)).toMatchObject({ id: attacker.user.id, email_verified: true });
    // Only the new provider session is left; the one the password holder had is gone.
    const sessions = await fixture().db.execute<{ token: string }>(
      sql`SELECT token FROM auth.session WHERE user_id = ${attacker.user.id}`,
    );
    expect(sessions.rows).toHaveLength(1);
    expect(
      await countOf(
        sql`SELECT count(*)::int AS count FROM auth.verification WHERE value = ${attacker.user.id}`,
      ),
    ).toBe(0);
    expect(sessions.rows[0]?.token).not.toBe(attacker.token);
    await expect(builtInAuth.verifyCliAccessToken(cli.access_token)).rejects.toThrow();
    // The old password no longer signs in.
    await resetRateLimits();
    const password = await pageRequest('/api/auth/sign-in/email', {
      method: 'POST',
      body: { email, password: 'correct horse battery staple' },
    });
    expect(password.status).toBe(401);
  },
);

test.skipIf(!dbUrl)(
  'an already verified account keeps its password when a provider links',
  async () => {
    const email = `social-verified-${suffix}@example.test`;
    const local = await signUpAs(email, 'verified');
    await fixture().db.execute(
      sql`UPDATE auth."user" SET email_verified = true WHERE id = ${local.user.id}`,
    );
    const result = await signInWith('github', { email });
    expect(result.status).toBe(302);
    const accounts = await fixture().db.execute<{ provider_id: string }>(
      sql`SELECT provider_id FROM auth.account WHERE user_id = ${local.user.id} ORDER BY provider_id`,
    );
    expect(accounts.rows).toStrictEqual([{ provider_id: 'credential' }, { provider_id: 'github' }]);
  },
);

test.skipIf(!dbUrl)(
  'a forged callback state and a foreign return address are refused',
  async () => {
    await resetRateLimits();
    const foreign = await fetch(`${origin}/api/auth/sign-in/social`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: baseUrl },
      body: JSON.stringify({ provider: 'google', callbackURL: 'https://evil.example/steal' }),
    });
    expect(foreign.status).toBe(403);
    const forged = await fetch(`${origin}/api/auth/callback/google?code=x&state=forged`, {
      redirect: 'manual',
    });
    expect(forged.headers.getSetCookie().join('')).not.toContain('session_token');
    expect(new URL(forged.headers.get('location') ?? '', baseUrl).pathname).not.toBe('/members');
  },
);

test.skipIf(!dbUrl)(
  'the pages offer the configured providers and keep the page policy',
  async () => {
    for (const path of ['/sign-in', '/device', '/accept-invitation']) {
      const response = await fetch(`${origin}${path}`);
      const html = await response.text();
      expect(html).toContain('id="social-google"');
      expect(html).toContain('id="social-github"');
      expect(response.headers.get('content-security-policy')).toMatch(
        /^default-src 'none'; script-src 'nonce-[^']+'; style-src 'nonce-[^']+'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'$/u,
      );
    }
  },
);

test.skipIf(!dbUrl)(
  'a person with no organization creates exactly one, even from two requests at once',
  async () => {
    const email = `social-org-${suffix}@example.test`;
    const signedIn = await signInWith('google', { email });
    const create = (name: string) =>
      fetch(`${origin}/api/auth/malm/organization/create`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', origin: baseUrl, cookie: signedIn.cookie },
        body: JSON.stringify({ name }),
      });
    await resetRateLimits();
    const both = await Promise.all([
      create(`Found230 Race A ${suffix}`),
      create(`Found230 Race B ${suffix}`),
    ]);
    expect(both.map((response) => response.status).sort()).toStrictEqual([200, 409]);
    const loser = both.find((response) => response.status === 409);
    expect(await loser?.json()).toStrictEqual({
      message: 'You already created an organization.',
      code: 'ORGANIZATION_LIMIT_REACHED',
    });
    const user = await userRow(email);
    expect(
      await countOf(
        sql`SELECT count(*)::int AS count FROM auth.organization WHERE created_by_user_id = ${user?.id ?? ''}`,
      ),
    ).toBe(1);
    expect(
      await countOf(
        sql`SELECT count(*)::int AS count FROM auth.member WHERE user_id = ${user?.id ?? ''} AND role = 'owner'`,
      ),
    ).toBe(1);
    const linked = await fixture().db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM malm.organizations o JOIN auth.organization a ON a.id = o.id WHERE a.created_by_user_id = ${user?.id ?? ''}`,
    );
    expect(linked.rows).toStrictEqual([{ count: 1 }]);
  },
);

test.skipIf(!dbUrl)(
  'being a member of other organizations does not use up the one a person can create',
  async () => {
    const email = `social-member-${suffix}@example.test`;
    const signedIn = await signInWith('github', { email });
    const user = await userRow(email);
    const other = await signUpAs(`social-member-owner-${suffix}@example.test`, 'member-owner');
    const organization = await createOrganizationFor(
      other.user.id,
      `Found230 Other ${suffix}`,
      `found230-other-${suffix}`,
    );
    await fixture().db.execute(
      sql`INSERT INTO auth.member (id, organization_id, user_id, role, created_at) VALUES (gen_random_uuid(), ${organization.id}, ${user?.id ?? ''}, 'member', now())`,
    );
    const created = await fetch(`${origin}/api/auth/malm/organization/create`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: baseUrl, cookie: signedIn.cookie },
      body: JSON.stringify({ name: `Found230 Own ${suffix}` }),
    });
    expect(created.status).toBe(200);
  },
);

test.skipIf(!dbUrl)(
  'someone with no account signs up from malm login, creates a second organization and approves the device',
  async () => {
    const email = `social-device-${suffix}@example.test`;
    const code = await requestDeviceCode();
    const signedIn = await signInWith(
      'google',
      { email },
      {
        callbackURL: `/device?user_code=${code.user_code}`,
        errorCallbackURL: `/device?user_code=${code.user_code}`,
      },
    );
    expect(signedIn.path).toBe(`/device?user_code=${code.user_code}`);
    const headers = {
      'content-type': 'application/json',
      origin: baseUrl,
      cookie: signedIn.cookie,
    };
    const created = await fetch(`${origin}/api/auth/malm/organization/create`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: `Found230 Device ${suffix}` }),
    });
    const organization = organizationResponseSchema.parse(await created.json());
    const approved = await fetch(`${origin}/api/auth/cli/device/approve`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ userCode: code.user_code, organizationId: organization.id }),
    });
    expect(approved.status).toBe(200);
  },
);

test.skipIf(!dbUrl)(
  'a provider sign-up follows the domain rule: company domains share an organization, Gmail does not',
  async () => {
    const orgOf = async (email: string) => {
      const rows = await fixture().db.execute<{ organization_id: string; role: string }>(
        sql`SELECT m.organization_id, m.role FROM auth.member m JOIN auth."user" u ON u.id = m.user_id WHERE u.email = ${email}`,
      );
      return rows.rows;
    };
    const company = `social-co-${suffix}.test`;
    await signInWith('google', { email: `a@${company}` });
    await signInWith('github', { email: `b@${company}` });
    const [owner] = await orgOf(`a@${company}`);
    expect(await orgOf(`b@${company}`)).toStrictEqual([
      { organization_id: owner?.organization_id, role: 'member' },
    ]);
    expect(owner?.role).toBe('owner');

    await signInWith('google', { email: `x-${suffix}@gmail.com` });
    await signInWith('google', { email: `y-${suffix}@gmail.com` });
    const [one] = await orgOf(`x-${suffix}@gmail.com`);
    const [two] = await orgOf(`y-${suffix}@gmail.com`);
    expect(one?.organization_id).not.toBe(two?.organization_id);
  },
);

test.skipIf(!dbUrl)(
  'sign-up closed: no account and no invitation is refused, an invitation is not',
  async () => {
    const closed = await createBuiltInAuth({
      databaseUrl: roleUrl(url, 'malm_auth'),
      secret,
      baseUrl,
      social: apps,
    });
    try {
      const stranger = `social-closed-${suffix}@example.test`;
      profile = { email: stranger, verified: true, name: 'Stranger' };
      const callback = async (email: string) => {
        profile = { email, verified: true, name: 'Pat Person' };
        await resetRateLimits();
        const start = await closed.handler(
          new Request(`${baseUrl}/api/auth/sign-in/social`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseUrl },
            body: JSON.stringify({
              provider: 'google',
              callbackURL: '/members',
              errorCallbackURL: '/sign-in',
            }),
          }),
        );
        const state =
          new URL(socialStartSchema.parse(await start.json()).url).searchParams.get('state') ?? '';
        const response = await closed.handler(
          new Request(`${baseUrl}/api/auth/callback/google?code=fake&state=${state}`, {
            headers: { cookie: cookieHeader(start.headers.getSetCookie()) },
          }),
        );
        return (
          new URL(response.headers.get('location') ?? '', baseUrl).pathname +
          new URL(response.headers.get('location') ?? '', baseUrl).search
        );
      };
      expect(await callback(stranger)).toMatch(/^\/sign-in\?error=SIGN_UP_CLOSED(&|$)/u);
      expect(await userRow(stranger)).toBeUndefined();

      const owner = await signUpAs(`social-closed-owner-${suffix}@example.test`, 'closed-owner');
      const organization = await createOrganizationFor(
        owner.user.id,
        `Found230 Closed ${suffix}`,
        `found230-closed-${suffix}`,
      );
      const invited = `social-closed-invited-${suffix}@example.test`;
      await inviteWithOperator(organization.id, invited);
      expect(await callback(invited)).toBe('/members');
      expect(await userRow(invited)).toMatchObject({ email_verified: true });
      // Creating an organization needs open sign-up: the endpoint does not exist here.
      const attempt = await closed.handler(
        new Request(`${baseUrl}/api/auth/malm/organization/create`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: baseUrl },
          body: JSON.stringify({ name: 'Nope' }),
        }),
      );
      expect(attempt.status).toBe(404);
    } finally {
      await closed.close();
    }
  },
);

test.skipIf(!dbUrl)(
  'two first sign-ins at once leave one account row, and a later sign-in works',
  async () => {
    const email = `social-parallel-${suffix}@example.test`;
    const local = await signUpAs(email, 'parallel');
    await Promise.all([signInWith('google', { email }), signInWith('google', { email })]);
    expect(
      await countOf(
        sql`SELECT count(*)::int AS count FROM auth.account WHERE user_id = ${local.user.id} AND provider_id = 'google'`,
      ),
    ).toBe(1);
    const later = await signInWith('google', { email });
    expect({ status: later.status, path: later.path }).toStrictEqual({
      status: 302,
      path: '/members',
    });
    expect(later.cookie).toContain('better-auth.session_token');
  },
);

test.skipIf(!dbUrl)('provider tokens are not stored', async () => {
  const email = `social-tokens-${suffix}@example.test`;
  await signInWith('google', { email });
  await signInWith('google', { email });
  const stored = await fixture().db.execute(
    sql`SELECT access_token, refresh_token, id_token FROM auth.account a JOIN auth."user" u ON u.id = a.user_id WHERE u.email = ${email} AND a.provider_id = 'google'`,
  );
  expect(stored.rows).toStrictEqual([{ access_token: null, refresh_token: null, id_token: null }]);
});

test.skipIf(!dbUrl)('the sign-in options list the configured providers', async () => {
  const response = await fetch(`${origin}/v1/public/auth-options`);
  expect(await response.json()).toStrictEqual({
    providers: ['google', 'github'],
    emailCode: false,
  });
});
