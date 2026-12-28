import { afterAll, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { createMailer } from '../../apps/api/src/auth/built-in/mail.ts';
import { startFakeSmtp } from '../support/fake-smtp.fixture.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  cookieHeader,
  createOrganizationFor,
  fixture,
  inviteWithOperator,
  pageRequest,
  requestDeviceCode,
  resetRateLimits,
  signUpAs,
  suffix,
  useBuiltInAuthServer,
} from './built-in-auth.fixture.ts';
import { choiceStatusSchema } from './built-in-auth.schema.ts';

const smtp = await startFakeSmtp();
useBuiltInAuthServer({
  mail: createMailer(smtp.settings, () => undefined, { rejectUnauthorized: false }),
});
afterAll(() => smtp.close());

const cookies = new Map<string, string>();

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
  cookies.set(email.toLowerCase(), cookieHeader(response.cookies));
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

const domainChoice = async (email: string, action: '' | '/join' | '/create' = '') => {
  await resetRateLimits();
  const { status, body } = await pageRequest(`/api/auth/malm/domain-choice${action}`, {
    method: 'POST',
    cookie: cookies.get(email) ?? '',
    body: {},
  });
  return { status, body };
};

/** What approving a CLI login for that organization answers this person. */
const cliApprovalStatus = async (email: string, organizationId: string | undefined) => {
  const code = await requestDeviceCode();
  const response = await pageRequest('/api/auth/cli/device/approve', {
    method: 'POST',
    cookie: cookies.get(email) ?? '',
    body: { userCode: code.user_code, organizationId },
  });
  return response.status;
};

const linkedProductOrganizations = async (organizationId: string) => {
  const rows = await fixture().db.execute(
    sql`SELECT 1 FROM malm.organizations WHERE id = ${organizationId}`,
  );
  return rows.rows.length;
};

test.skipIf(!dbUrl)(
  'the next person of a company domain has no access until they choose, then joins as a member',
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
    const choice = {
      status: 200,
      body: { status: 'choice', organization: { name: domain, domain, memberCount: 1 } },
    };
    expect(await membershipsOf(second)).toStrictEqual([]);
    expect(await domainChoice(second)).toStrictEqual(choice);
    // Coming back later still shows it, and nothing of the organization is readable meanwhile.
    expect(await signUpWithCode(second)).toBe(200);
    expect(await domainChoice(second)).toStrictEqual(choice);
    const listed = await pageRequest('/api/auth/organization/list', {
      cookie: cookies.get(second) ?? '',
    });
    expect(listed.body).toStrictEqual([]);
    expect(await cliApprovalStatus(second, owned?.organization_id)).toBe(403);
    expect(await domainChoice(second, '/join')).toStrictEqual({
      status: 200,
      body: { organizationId: owned?.organization_id },
    });
    expect((await domainChoice(second, '/join')).status).toBe(409);
    expect((await domainChoice(second)).body).toStrictEqual({ status: 'none' });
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
    // The same domain in capitals matches, so that person is asked to choose.
    expect(organizations[3]).toBeUndefined();
    expect((await domainChoice(`d@${domain}`)).body).toStrictEqual({
      status: 'choice',
      organization: { name: domain, domain, memberCount: 1 },
    });
    expect(new Set(organizations.slice(0, 3)).size).toBe(3);
    expect(found.map((rows) => rows[0]?.domain)).toStrictEqual([
      domain,
      `evil-${domain}`,
      `sub.${domain}`,
      undefined,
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
    expect((await domainChoice(`refused@${domain}`)).body).toStrictEqual({ status: 'none' });
    await setJoin(true);
    expect(await signUpWithCode(`joined@${domain}`)).toBe(200);
    expect((await domainChoice(`joined@${domain}`, '/join')).status).toBe(200);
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
      emails.map(async (email) => {
        const response = await pageRequest('/api/auth/sign-in/email-otp', {
          method: 'POST',
          body: { email, otp: codeFor(email) },
        });
        cookies.set(email, cookieHeader(response.cookies));
        return response.status;
      }),
    );
    expect(statuses).toStrictEqual([200, 200, 200]);
    const roles = (await Promise.all(emails.map((email) => membershipsOf(email)))).flat();
    expect(roles.map((row) => row.role)).toStrictEqual(['owner']);
    const states = await Promise.all(emails.map((email) => domainChoice(email)));
    expect(states.map((state) => choiceStatusSchema.parse(state.body).status).sort()).toStrictEqual(
      ['choice', 'choice', 'none'],
    );
  },
);

test.skipIf(!dbUrl)('a password account gets no organization from the domain rule', async () => {
  const email = `password@exact-${suffix}.test`;
  await signUpAs(email, 'password');
  expect(await membershipsOf(email)).toStrictEqual([]);
});

/** An owner of a new company domain, and a second person of it who has not chosen yet. */
const pendingPerson = async (label: string) => {
  const domain = `${label}-${suffix}.test`;
  const owner = `owner@${domain}`;
  const person = `person@${domain}`;
  expect(await signUpWithCode(owner)).toBe(200);
  expect(await signUpWithCode(person)).toBe(200);
  const [owned] = await membershipsOf(owner);
  return { domain, person, organizationId: owned?.organization_id ?? '' };
};

test.skipIf(!dbUrl)('choosing a new organization makes a private one of their own', async () => {
  const { person, organizationId } = await pendingPerson('create');
  const created = await domainChoice(person, '/create');
  expect(created.status).toBe(200);
  const own = await membershipsOf(person);
  expect(own).toStrictEqual([
    { organization_id: own[0]?.organization_id, role: 'owner', domain: null },
  ]);
  expect(own[0]?.organization_id).not.toBe(organizationId);
  expect(await linkedProductOrganizations(own[0]?.organization_id ?? '')).toBe(1);
  expect((await domainChoice(person, '/create')).status).toBe(409);
});

test.skipIf(!dbUrl)('joining turned off before they chose gives them their own', async () => {
  const { person, organizationId } = await pendingPerson('turnedoff');
  await fixture().db.execute(
    sql`UPDATE auth.organization SET domain_join = false WHERE id = ${organizationId}`,
  );
  expect((await domainChoice(person, '/join')).status).toBe(409);
  expect((await domainChoice(person)).body).toStrictEqual({ status: 'created' });
  const own = await membershipsOf(person);
  expect([own.length, own[0]?.role, own[0]?.domain]).toStrictEqual([1, 'owner', null]);
});

test.skipIf(!dbUrl)('a pending invitation wins over the choice', async () => {
  const { person, organizationId } = await pendingPerson('invited');
  const inviter = await signUpAs(`inviter@other-${suffix}.test`, 'inviter');
  const other = await createOrganizationFor(
    inviter.user.id,
    `Found230 invite ${suffix}`,
    `found230-invite-${suffix}`,
  );
  const { invitation } = await inviteWithOperator(other.id, person);
  expect((await domainChoice(person)).body).toStrictEqual({
    status: 'invitation',
    invitationId: invitation.id,
  });
  expect(await membershipsOf(person)).toStrictEqual([]);
  expect(organizationId).not.toBe(other.id);
});

test.skipIf(!dbUrl)('a removed member is never offered a rejoin', async () => {
  const { person } = await pendingPerson('removed');
  expect((await domainChoice(person, '/join')).status).toBe(200);
  await fixture().db.execute(
    sql`DELETE FROM auth.member WHERE user_id = (SELECT id FROM auth."user" WHERE email = ${person})`,
  );
  expect(await signUpWithCode(person)).toBe(200);
  expect((await domainChoice(person)).body).toStrictEqual({ status: 'none' });
  expect((await domainChoice(person, '/join')).status).toBe(409);
});

test.skipIf(!dbUrl)(
  'an invited new person gets no organization of their own, whatever their domain',
  async () => {
    const inviter = await signUpAs(`inviter2@other-${suffix}.test`, 'inviter2');
    const other = await createOrganizationFor(
      inviter.user.id,
      `Found230 nomatch ${suffix}`,
      `found230-nomatch-${suffix}`,
    );
    const person = `guest-${suffix}@gmail.com`;
    const { invitation } = await inviteWithOperator(other.id, person);
    expect(await signUpWithCode(person)).toBe(200);
    expect(await membershipsOf(person)).toStrictEqual([]);
    expect((await domainChoice(person)).body).toStrictEqual({
      status: 'invitation',
      invitationId: invitation.id,
    });
  },
);

test.skipIf(!dbUrl)(
  'a first person who declines an invitation claims their company domain',
  async () => {
    const domain = `declined-${suffix}.test`;
    const person = `first@${domain}`;
    const colleague = `second@${domain}`;
    const inviter = await signUpAs(`inviter3@other-${suffix}.test`, 'inviter3');
    const other = await createOrganizationFor(
      inviter.user.id,
      `Found230 declined ${suffix}`,
      `found230-declined-${suffix}`,
    );
    const { invitation } = await inviteWithOperator(other.id, person);
    expect(await signUpWithCode(person)).toBe(200);
    await resetRateLimits();
    const declined = await pageRequest('/api/auth/organization/reject-invitation', {
      method: 'POST',
      cookie: cookies.get(person) ?? '',
      body: { invitationId: invitation.id },
    });
    expect(declined.status).toBe(200);
    expect((await domainChoice(person)).body).toStrictEqual({ status: 'created' });
    const [owned] = await membershipsOf(person);
    expect(await membershipsOf(person)).toStrictEqual([
      { organization_id: owned?.organization_id, role: 'owner', domain },
    ]);
    expect(await linkedProductOrganizations(owned?.organization_id ?? '')).toBe(1);
    expect(await signUpWithCode(colleague)).toBe(200);
    expect((await domainChoice(colleague)).body).toStrictEqual({
      status: 'choice',
      organization: { name: domain, domain, memberCount: 1 },
    });
  },
);
