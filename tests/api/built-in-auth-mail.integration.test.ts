import { afterAll, expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { createMailer } from '../../apps/api/src/auth/built-in/mail.ts';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import {
  errorResponseSchema,
  invitedWithMailSchema,
  inviteMailOutputSchema,
  mailStatusSchema,
  resetMailOutputSchema,
} from './built-in-auth.schema.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import { startFakeSmtp } from '../support/fake-smtp.fixture.ts';
import {
  useBuiltInAuthServer,
  suffix,
  baseUrl,
  fixture,
  adminEnv,
  adminOutput,
  tokenFromLink,
  resetPasswordWith,
  signUpAs,
  createOrganizationFor,
  signInForPage,
  pageRequest,
  inviteWithOperator,
  registerFromInvitation,
  resetRateLimits,
  goodSignIn,
} from './built-in-auth.fixture.ts';

const smtp = await startFakeSmtp();
const mailErrors: string[] = [];
useBuiltInAuthServer({
  mail: createMailer(smtp.settings, (code) => mailErrors.push(code), {
    rejectUnauthorized: false,
  }),
});
afterAll(() => smtp.close());

const invite = (cookie: string, organizationId: string, person: { email: string; role?: string }) =>
  pageRequest('/api/auth/organization/invite-member', {
    method: 'POST',
    cookie,
    body: { role: 'member', ...person, organizationId },
  });

const idFromMail = (text: string | undefined) => {
  const id = new URL(/https?:\/\/\S+/u.exec(text ?? '')?.[0] ?? 'about:blank').searchParams.get(
    'id',
  );
  expect.assert(id);
  return id;
};

const team = async (label: string) => {
  const owner = await signUpAs(`mail-${label}-owner-${suffix}@example.test`, `${label}-owner`);
  const organization = await createOrganizationFor(
    owner.user.id,
    `Mail ${label} ${suffix}`,
    `mail-${label}-${suffix}`,
  );
  const joined = async (role: 'admin' | 'member') => {
    const email = `mail-${label}-${role}-${suffix}@example.test`;
    const { invitation } = await inviteWithOperator(organization.id, email, role);
    await registerFromInvitation(invitation.id, `${label}-${role}`);
    return { email, cookie: await signInForPage(email) };
  };
  return {
    organization,
    ownerCookie: await signInForPage(owner.user.email),
    admin: await joined('admin'),
    member: await joined('member'),
  };
};

test.skipIf(!dbUrl)(
  'an invitation email names the organization and inviter, and its link registers the person',
  async () => {
    const { db } = fixture();
    const { organization, ownerCookie } = await team('send');
    await resetRateLimits();
    const email = `mail-send-new-${suffix}@example.test`;
    smtp.received.length = 0;

    const response = await invite(ownerCookie, organization.id, { email, role: 'admin' });
    expect({
      status: response.status,
      email: invitedWithMailSchema.parse(response.body).email,
    }).toStrictEqual({ status: 200, email: 'sent' });
    expect(smtp.received).toHaveLength(1);
    const [mail] = smtp.received;
    expect(mail?.to).toStrictEqual([email]);
    expect(mail?.secure).toBe(true);
    expect(mail?.subject).toBe(`User send-owner invited you to ${organization.name} on Malm`);
    expect(mail?.text).toContain('expires in 48 hours');
    const id = idFromMail(mail?.text);
    expect(mail?.text).toContain(`${baseUrl}/accept-invitation?id=${id}`);
    expect(id).toBe(invitedWithMailSchema.parse(response.body).id);

    const registered = await registerFromInvitation(id, 'send-new');
    expect(registered.user.email).toBe(email);
    const member = await db.execute<{ role: string }>(
      sql`SELECT role FROM auth.member WHERE user_id = ${registered.user.id}`,
    );
    expect(member.rows).toStrictEqual([{ role: 'admin' }]);
  },
);

test.skipIf(!dbUrl)(
  'a send failure keeps the invitation and logs only the error code',
  async () => {
    const { db } = fixture();
    const { organization, ownerCookie } = await team('fail');
    await resetRateLimits();
    const email = `mail-fail-new-${suffix}@example.test`;
    smtp.received.length = 0;
    mailErrors.length = 0;
    smtp.state.refuseRecipients = true;
    try {
      const response = await invite(ownerCookie, organization.id, { email });
      const body = invitedWithMailSchema.parse(response.body);
      expect({ status: response.status, email: body.email }).toStrictEqual({
        status: 200,
        email: 'failed',
      });
      const stored = await db.execute(
        sql`SELECT status FROM auth.invitation WHERE id = ${body.id} AND email = ${email}`,
      );
      expect(stored.rows).toStrictEqual([{ status: 'pending' }]);
      expect(mailErrors).toStrictEqual(['EENVELOPE']);
      expect(smtp.received).toStrictEqual([]);
      expect((await registerFromInvitation(body.id, 'fail-new')).user.email).toBe(email);
    } finally {
      smtp.state.refuseRecipients = false;
    }
  },
);

test.skipIf(!dbUrl)(
  'several people are invited one by one, each with its own email and link',
  async () => {
    const { db } = fixture();
    const { organization, ownerCookie } = await team('many');
    await resetRateLimits();
    const emails = ['a', 'b', 'c'].map((name) => `mail-many-${name}-${suffix}@example.test`);
    smtp.received.length = 0;
    const results = [];
    for (const email of emails) {
      results.push(await invite(ownerCookie, organization.id, { email }));
    }
    expect(results.map((result) => result.status)).toStrictEqual([200, 200, 200]);
    expect(smtp.received.map((mail) => mail.to)).toStrictEqual(emails.map((email) => [email]));
    const ids = results.map((result) => invitedWithMailSchema.parse(result.body).id);
    expect(new Set(ids).size).toBe(3);
    expect(smtp.received.map((mail) => idFromMail(mail.text))).toStrictEqual(ids);
    const stored = await db.execute(
      sql`SELECT count(*)::int AS n FROM auth.invitation WHERE organization_id = ${organization.id} AND status = 'pending' AND email IN (${sql.join(
        emails.map((email) => sql`${email}`),
        sql`, `,
      )})`,
    );
    expect(stored.rows).toStrictEqual([{ n: 3 }]);
  },
);

const operatorEnv = () => ({
  ...adminEnv(),
  SMTP_HOST: smtp.settings.host,
  SMTP_PORT: String(smtp.settings.port),
  SMTP_USER: smtp.settings.user,
  SMTP_PASSWORD: smtp.settings.password,
  SMTP_FROM: smtp.settings.from,
});

/** The operator process takes no certificate option, so the self-signed test certificate is allowed here. */
const withSelfSignedTls = async <T>(run: () => Promise<T>) => {
  const before = process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
  process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';
  try {
    return await run();
  } finally {
    if (before === undefined) {
      delete process.env['NODE_TLS_REJECT_UNAUTHORIZED'];
    } else {
      process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = before;
    }
  }
};

test.skipIf(!dbUrl)('the operator invite emails the link and still prints it', async () => {
  const { organization } = await team('op');
  const email = `mail-op-new-${suffix}@example.test`;
  smtp.received.length = 0;
  const output = await withSelfSignedTls(async () =>
    adminOutput(
      inviteMailOutputSchema,
      await runAuthAdmin(
        ['invite', '--org', organization.id, '--email', email, '--role', 'member'],
        operatorEnv(),
      ),
    ),
  );
  expect(output.mail).toBe('sent');
  expect(smtp.received.map((mail) => mail.to)).toStrictEqual([[email]]);
  expect(smtp.received[0]?.text).toContain(output.acceptUrl);

  const without = await runAuthAdmin(
    ['invite', '--org', organization.id, '--email', email, '--role', 'member'],
    adminEnv(),
  );
  expect(adminOutput(mailStatusSchema, without)).toStrictEqual({ mail: 'off' });
  expect(smtp.received).toHaveLength(1);
});

test.skipIf(!dbUrl)('the operator reset-link emails the link and still prints it', async () => {
  const { member } = await team('reset');
  smtp.received.length = 0;
  const output = await withSelfSignedTls(async () =>
    adminOutput(
      resetMailOutputSchema,
      await runAuthAdmin(['reset-link', '--email', member.email], operatorEnv()),
    ),
  );
  expect(output.mail).toBe('sent');
  expect(smtp.received[0]?.to).toStrictEqual([member.email]);
  expect(smtp.received[0]?.text).toContain(output.resetUrl);
  expect(smtp.received[0]?.text).toContain('expires in 1 hour');
  expect(
    (await resetPasswordWith(tokenFromLink(output.resetUrl), 'a brand new password')).status,
  ).toBe(200);
  expect((await goodSignIn(member.email)).status).toBe(401);
});

test.skipIf(!dbUrl)(
  'the operator refuses a partial mail setting and names what is missing',
  async () => {
    const partial = Object.fromEntries(
      Object.entries(operatorEnv()).filter(
        ([name]) => !['SMTP_PASSWORD', 'SMTP_FROM'].includes(name),
      ),
    );
    expect(await runAuthAdmin(['unlock', '--email', 'a@example.test'], partial)).toStrictEqual({
      ok: false,
      error: {
        code: 'MISSING_ENV',
        message: 'Set SMTP_FROM, SMTP_PASSWORD to run the operator commands.',
      },
    });
  },
);

test.skipIf(!dbUrl)(
  'the browser reset endpoint emails a working link once mail is on',
  async () => {
    const { member } = await team('browser');
    await resetRateLimits();
    smtp.received.length = 0;
    const response = await pageRequest('/api/auth/request-password-reset', {
      method: 'POST',
      body: { email: member.email },
    });
    expect(response.status).toBe(200);
    const unknown = await pageRequest('/api/auth/request-password-reset', {
      method: 'POST',
      body: { email: `mail-browser-nobody-${suffix}@example.test` },
    });
    expect({ status: unknown.status, body: unknown.body }).toStrictEqual({
      status: 200,
      body: response.body,
    });
    expect(smtp.received).toHaveLength(1);
    const link = /https?:\/\/\S+/u.exec(smtp.received[0]?.text ?? '')?.[0] ?? '';
    expect(link.startsWith(`${baseUrl}/reset-password?token=`)).toBe(true);
    expect((await resetPasswordWith(tokenFromLink(link), 'a brand new password')).status).toBe(200);
  },
);

const roleOf = async (userEmail: string, organizationId: string) => {
  const { db } = fixture();
  const rows = await db.execute<{ id: string; role: string }>(
    sql`SELECT m.id, m.role FROM auth.member m JOIN auth."user" u ON u.id = m.user_id WHERE u.email = ${userEmail} AND m.organization_id = ${organizationId}`,
  );
  const row = rows.rows[0];
  expect.assert(row);
  return row;
};

const setRole = async (
  cookie: string,
  organizationId: string,
  change: { member: { id: string }; role: string },
) => {
  const response = await pageRequest('/api/auth/organization/update-member-role', {
    method: 'POST',
    cookie,
    body: { memberId: change.member.id, role: change.role, organizationId },
  });
  return {
    status: response.status,
    code: response.status === 200 ? undefined : errorResponseSchema.parse(response.body).code,
  };
};

test.skipIf(!dbUrl)('role changes follow the owner and admin rules on the server', async () => {
  const { organization, ownerCookie, admin, member } = await team('roles');
  const other = await team('roles-other');
  await resetRateLimits();
  const memberRow = await roleOf(member.email, organization.id);
  const adminRow = await roleOf(admin.email, organization.id);
  const ownerEmail = `mail-roles-owner-${suffix}@example.test`;
  const ownerRow = await roleOf(ownerEmail, organization.id);

  const outcomes = {
    memberCannot: await setRole(member.cookie, organization.id, {
      member: memberRow,
      role: 'admin',
    }),
    otherOrganizationAdmin: await setRole(other.admin.cookie, organization.id, {
      member: memberRow,
      role: 'admin',
    }),
    adminMakesOwner: await setRole(admin.cookie, organization.id, {
      member: memberRow,
      role: 'owner',
    }),
    adminDemotesOwner: await setRole(admin.cookie, organization.id, {
      member: ownerRow,
      role: 'member',
    }),
    lastOwnerStays: await setRole(ownerCookie, organization.id, {
      member: ownerRow,
      role: 'admin',
    }),
    adminPromotesMember: await setRole(admin.cookie, organization.id, {
      member: memberRow,
      role: 'admin',
    }),
    ownerDemotesAdmin: await setRole(ownerCookie, organization.id, {
      member: adminRow,
      role: 'member',
    }),
  };
  expect(outcomes).toStrictEqual({
    memberCannot: { status: 403, code: 'YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER' },
    otherOrganizationAdmin: { status: 400, code: 'MEMBER_NOT_FOUND' },
    adminMakesOwner: { status: 403, code: 'YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER' },
    adminDemotesOwner: { status: 403, code: 'YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER' },
    lastOwnerStays: {
      status: 400,
      code: 'YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER',
    },
    adminPromotesMember: { status: 200, code: undefined },
    ownerDemotesAdmin: { status: 200, code: undefined },
  });
  expect([
    (await roleOf(member.email, organization.id)).role,
    (await roleOf(admin.email, organization.id)).role,
    (await roleOf(ownerEmail, organization.id)).role,
  ]).toStrictEqual(['admin', 'member', 'owner']);
});
