import { afterAll, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { createMailer } from '../../apps/api/src/auth/built-in/mail.ts';
import { startFakeSmtp } from '../support/fake-smtp.fixture.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { errorBodySchema, signedInSchema } from './built-in-auth.schema.ts';
import {
  useBuiltInAuthServer,
  suffix,
  fixture,
  signUpAs,
  createOrganizationFor,
  cliPairFor,
  pageRequest,
  resetRateLimits,
  origin,
} from './built-in-auth.fixture.ts';

const smtp = await startFakeSmtp();
useBuiltInAuthServer({
  mail: createMailer(smtp.settings, () => undefined, { rejectUnauthorized: false }),
});
afterAll(() => smtp.close());

const requestCode = async (email: string) => {
  await resetRateLimits();
  smtp.received.length = 0;
  const response = await pageRequest('/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    body: { email, type: 'sign-in' },
  });
  return {
    status: response.status,
    code: /sign-in code is (\d{6})/u.exec(smtp.received[0]?.text ?? '')?.[1],
  };
};

const signInWith = async (email: string, otp: string) => {
  await resetRateLimits();
  return pageRequest('/api/auth/sign-in/email-otp', { method: 'POST', body: { email, otp } });
};

test.skipIf(!dbUrl)(
  'a code from the mail server signs in once, and only for its own email',
  async () => {
    const email = `code-a-${suffix}@example.test`;
    const other = `code-b-${suffix}@example.test`;
    await signUpAs(email, 'code-a');
    await signUpAs(other, 'code-b');
    const issued = await requestCode(email);
    expect(issued.status).toBe(200);
    expect(smtp.received.map((mail) => mail.to)).toStrictEqual([[email]]);
    expect(smtp.received[0]?.subject).toBe('Your Malm sign-in code');
    expect(smtp.received[0]?.text).toContain('expires in 5 minutes');
    expect(issued.code).toMatch(/^\d{6}$/u);
    const code = issued.code ?? '';

    expect((await signInWith(other, code)).status).toBe(400);
    const signedIn = await signInWith(email, code);
    expect({
      status: signedIn.status,
      user: signedInSchema.parse(signedIn.body).user.email,
    }).toStrictEqual({
      status: 200,
      user: email,
    });
    expect((await signInWith(email, code)).status).toBe(400);
  },
);

test.skipIf(!dbUrl)(
  'a code stops working after three wrong tries and after it expires',
  async () => {
    const { db } = fixture();
    const email = `code-limit-${suffix}@example.test`;
    await signUpAs(email, 'code-limit');
    const { code } = await requestCode(email);
    expect.assert(code);
    const wrong = code === '000000' ? '111111' : '000000';
    await resetRateLimits();
    const tries = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      tries.push((await signInWith(email, wrong)).status);
    }
    expect(tries).toStrictEqual([400, 400, 400]);
    expect((await signInWith(email, code)).status).toBe(403);

    const expired = await requestCode(email);
    await db.execute(
      sql`UPDATE auth.verification SET expires_at = now() - interval '1 minute' WHERE identifier LIKE ${`%${email}%`}`,
    );
    await resetRateLimits();
    expect((await signInWith(email, expired.code ?? '')).status).toBe(400);
  },
);

test.skipIf(!dbUrl)('an email with no account gets a code and signs up with it', async () => {
  const { db } = fixture();
  const email = `code-new-${suffix}@example.test`;
  const issued = await requestCode(email);
  expect(issued.code).toMatch(/^\d{6}$/u);
  expect((await signInWith(email, issued.code ?? '')).status).toBe(200);
  const rows = await db.execute(sql`SELECT email_verified FROM auth."user" WHERE email = ${email}`);
  expect(rows.rows).toStrictEqual([{ email_verified: true }]);
});

test.skipIf(!dbUrl)(
  'the sixth code request for one email in an hour is refused with no mail; another email is not',
  async () => {
    const { db } = fixture();
    const email = `Code-Cap-${suffix}@example.test`;
    const other = `code-cap-other-${suffix}@example.test`;
    const request = async (address: string) => {
      // Only the per-address limiter of Better Auth is cleared; the per-email cap stays.
      await db.execute(sql`DELETE FROM auth.rate_limit WHERE key NOT LIKE E'sign-in-code\n%'`);
      return pageRequest('/api/auth/email-otp/send-verification-otp', {
        method: 'POST',
        body: { email: address, type: 'sign-in' },
      });
    };
    await resetRateLimits();
    smtp.received.length = 0;
    const statuses = [];
    for (let attempt = 0; attempt < 5; attempt++) {
      statuses.push((await request(attempt % 2 === 0 ? email : email.toLowerCase())).status);
    }
    expect(statuses).toStrictEqual([200, 200, 200, 200, 200]);
    expect(smtp.received).toHaveLength(5);

    const refused = await request(email);
    expect(refused.status).toBe(429);
    const error = errorBodySchema.parse(refused.body);
    expect(error.code).toBe('SIGN_IN_CODE_LIMIT');
    expect(error.message).toMatch(
      /^Too many sign-in codes were requested for this email\. Try again after \d{4}-/u,
    );
    expect(smtp.received).toHaveLength(5);

    expect((await request(other)).status).toBe(200);
    expect(smtp.received).toHaveLength(6);
  },
);

test.skipIf(!dbUrl)(
  'a code sign-in on an unverified account ends its CLI login and password; a verified one keeps its login',
  async () => {
    const { builtInAuth, db } = fixture();
    const invited = `code-revoke-${suffix}@example.test`;
    const owner = await signUpAs(invited, 'code-revoke');
    const organization = await createOrganizationFor(
      owner.user.id,
      `Code Revoke ${suffix}`,
      `code-revoke-${suffix}`,
    );
    const cli = await cliPairFor(owner.token, organization.id);

    const wrongCode = await requestCode(invited);
    expect.assert(wrongCode.code);
    expect(
      (await signInWith(invited, wrongCode.code === '000000' ? '111111' : '000000')).status,
    ).toBe(400);
    await expect(builtInAuth.verifyCliAccessToken(cli.access_token)).resolves.toMatchObject({
      actor: { id: owner.user.id },
    });

    const signedIn = await signInWith(invited, wrongCode.code);
    expect(signedIn.status).toBe(200);
    await expect(builtInAuth.verifyCliAccessToken(cli.access_token)).rejects.toThrow();
    await resetRateLimits();
    const passwordSignIn = await pageRequest('/api/auth/sign-in/email', {
      method: 'POST',
      body: { email: invited, password: 'correct horse battery staple' },
    });
    expect(passwordSignIn.status).toBe(401);
    expect(signedInSchema.parse(signedIn.body).user.email).toBe(invited);
    // Only the code session is left; the password session made before is gone.
    const sessions = await db.execute<{ token: string }>(
      sql`SELECT token FROM auth.session WHERE user_id = ${owner.user.id}`,
    );
    expect(sessions.rows).toHaveLength(1);
    expect(sessions.rows[0]?.token).not.toBe(owner.token);

    const verified = await signUpAs(`code-keep-${suffix}@example.test`, 'code-keep');
    await db.execute(
      sql`UPDATE auth."user" SET email_verified = true WHERE id = ${verified.user.id}`,
    );
    const keptOrganization = await createOrganizationFor(
      verified.user.id,
      `Code Keep ${suffix}`,
      `code-keep-${suffix}`,
    );
    const kept = await cliPairFor(verified.token, keptOrganization.id);
    const keptCode = await requestCode(verified.user.email);
    expect((await signInWith(verified.user.email, keptCode.code ?? '')).status).toBe(200);
    await expect(builtInAuth.verifyCliAccessToken(kept.access_token)).resolves.toMatchObject({
      actor: { id: verified.user.id },
    });
  },
);

test.skipIf(!dbUrl)(
  'the sign-in options announce email codes when there is a mail server',
  async () => {
    const response = await fetch(`${origin}/v1/public/auth-options`);
    expect(await response.json()).toStrictEqual({ providers: [], emailCode: true });
  },
);
