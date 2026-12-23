import { afterAll, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { createMailer } from '../../apps/api/src/auth/built-in/mail.ts';
import { startFakeSmtp } from '../support/fake-smtp.fixture.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  fixture,
  pageRequest,
  resetRateLimits,
  signUpAs,
  suffix,
  useBuiltInAuthServer,
} from './built-in-auth.fixture.ts';

const smtp = await startFakeSmtp();
useBuiltInAuthServer({
  mail: createMailer(smtp.settings, () => undefined, { rejectUnauthorized: false }),
});
afterAll(() => smtp.close());

/** First sign-in with a code, the way the web app does it: request the code, then send it back. */
const signUpWithCode = async (email: string) => {
  await resetRateLimits();
  smtp.received.length = 0;
  await pageRequest('/api/auth/email-otp/send-verification-otp', {
    method: 'POST',
    body: { email, type: 'sign-in' },
  });
  const otp = /sign-in code is (\d{6})/u.exec(smtp.received[0]?.text ?? '')?.[1];
  await resetRateLimits();
  const response = await pageRequest('/api/auth/sign-in/email-otp', {
    method: 'POST',
    body: { email, otp },
  });
  return response.status;
};

const membershipsOf = async (email: string) => {
  const rows = await fixture().db.execute<{
    organization_id: string;
    role: string;
    domain: string | null;
  }>(
    sql`SELECT m.organization_id, m.role, o.domain FROM auth.member m
        JOIN auth.organization o ON o.id = m.organization_id
        JOIN auth."user" u ON u.id = m.user_id WHERE u.email = ${email}`,
  );
  return rows.rows;
};

const linkedProductOrganizations = async (organizationId: string) => {
  const rows = await fixture().db.execute(
    sql`SELECT 1 FROM malm.organizations WHERE id = ${organizationId}`,
  );
  return rows.rows.length;
};

test.skipIf(!dbUrl)(
  'a company domain creates an organization with its domain, and the next person joins it as a member',
  async () => {
    const domain = `acme-${suffix}.test`;
    const first = `first@${domain}`;
    const second = `second@${domain}`;
    expect(await signUpWithCode(first)).toBe(200);
    expect(await signUpWithCode(second)).toBe(200);
    const [owned] = await membershipsOf(first);
    expect(await membershipsOf(first)).toStrictEqual([
      { organization_id: owned?.organization_id, role: 'owner', domain },
    ]);
    expect(await membershipsOf(second)).toStrictEqual([
      { organization_id: owned?.organization_id, role: 'member', domain },
    ]);
    expect(await linkedProductOrganizations(owned?.organization_id ?? '')).toBe(1);
  },
);

test.skipIf(!dbUrl)(
  'only the exact domain matches: a look-alike or a subdomain gets its own organization',
  async () => {
    const domain = `exact-${suffix}.test`;
    const people = [
      `a@${domain}`,
      `b@evil-${domain}`,
      `c@sub.${domain}`,
      `d@${domain.toUpperCase()}`,
    ];
    for (const email of people) {
      expect(await signUpWithCode(email)).toBe(200);
    }
    const found = await Promise.all(people.map((email) => membershipsOf(email.toLowerCase())));
    const organizations = found.map((rows) => rows[0]?.organization_id);
    expect(organizations[3]).toBe(organizations[0]);
    expect(new Set(organizations).size).toBe(3);
    expect(found.map((rows) => rows[0]?.domain)).toStrictEqual([
      domain,
      `evil-${domain}`,
      `sub.${domain}`,
      domain,
    ]);
  },
);

test.skipIf(!dbUrl)(
  'with joining off a new person gets a private organization and the domain stays; on again, they join',
  async () => {
    const domain = `closed-${suffix}.test`;
    expect(await signUpWithCode(`owner@${domain}`)).toBe(200);
    const [owned] = await membershipsOf(`owner@${domain}`);
    const setJoin = (join: boolean) =>
      fixture().db.execute(
        sql`UPDATE auth.organization SET domain_join = ${join} WHERE id = ${owned?.organization_id}`,
      );
    await setJoin(false);
    expect(await signUpWithCode(`refused@${domain}`)).toBe(200);
    const refused = await membershipsOf(`refused@${domain}`);
    expect(refused).toStrictEqual([
      { organization_id: refused[0]?.organization_id, role: 'owner', domain: null },
    ]);
    expect(refused[0]?.organization_id).not.toBe(owned?.organization_id);
    await setJoin(true);
    expect(await signUpWithCode(`joined@${domain}`)).toBe(200);
    expect(await membershipsOf(`joined@${domain}`)).toStrictEqual([
      { organization_id: owned?.organization_id, role: 'member', domain },
    ]);
  },
);

test.skipIf(!dbUrl)('two Gmail users get separate organizations with no domain', async () => {
  const one = `pat-${suffix}@gmail.com`;
  const two = `sam-${suffix}@gmail.com`;
  expect(await signUpWithCode(one)).toBe(200);
  expect(await signUpWithCode(two)).toBe(200);
  const [first] = await membershipsOf(one);
  const [other] = await membershipsOf(two);
  expect([first?.role, first?.domain, other?.role, other?.domain]).toStrictEqual([
    'owner',
    null,
    'owner',
    null,
  ]);
  expect(first?.organization_id).not.toBe(other?.organization_id);
});

test.skipIf(!dbUrl)(
  'two QQ and Yandex users get separate organizations with no domain',
  async () => {
    const people = [`pat-${suffix}@qq.com`, `sam-${suffix}@qq.com`, `lee-${suffix}@yandex.ru`];
    for (const email of people) {
      expect(await signUpWithCode(email)).toBe(200);
    }
    const found = await Promise.all(people.map((email) => membershipsOf(email)));
    expect(found.map((rows) => [rows[0]?.role, rows[0]?.domain])).toStrictEqual([
      ['owner', null],
      ['owner', null],
      ['owner', null],
    ]);
    expect(new Set(found.map((rows) => rows[0]?.organization_id)).size).toBe(3);
  },
);

test.skipIf(!dbUrl)(
  'two first users of a new company domain at once end in one organization',
  async () => {
    const domain = `race-${suffix}.test`;
    const emails = [`one@${domain}`, `two@${domain}`, `three@${domain}`];
    // The fake SMTP inbox is shared, so request every code first and read each by recipient.
    await resetRateLimits();
    smtp.received.length = 0;
    for (const email of emails) {
      await pageRequest('/api/auth/email-otp/send-verification-otp', {
        method: 'POST',
        body: { email, type: 'sign-in' },
      });
    }
    const codeFor = (email: string) =>
      /sign-in code is (\d{6})/u.exec(
        smtp.received.find((mail) => mail.to.includes(email))?.text ?? '',
      )?.[1];
    await resetRateLimits();
    const statuses = await Promise.all(
      emails.map(
        async (email) =>
          (
            await pageRequest('/api/auth/sign-in/email-otp', {
              method: 'POST',
              body: { email, otp: codeFor(email) },
            })
          ).status,
      ),
    );
    expect(statuses).toStrictEqual([200, 200, 200]);
    const roles = (await Promise.all(emails.map((email) => membershipsOf(email)))).flat();
    expect(new Set(roles.map((row) => row.organization_id)).size).toBe(1);
    expect(roles.map((row) => row.role).sort()).toStrictEqual(['member', 'member', 'owner']);
  },
);

test.skipIf(!dbUrl)('a password account gets no organization from the domain rule', async () => {
  const email = `password@exact-${suffix}.test`;
  await signUpAs(email, 'password');
  expect(await membershipsOf(email)).toStrictEqual([]);
});
