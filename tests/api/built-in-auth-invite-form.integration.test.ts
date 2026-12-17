import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { errorResponseSchema, pageInvitationSchema } from './built-in-auth.schema.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  suffix,
  fixture,
  signUpAs,
  createOrganizationFor,
  signInForPage,
  pageRequest,
  inviteWithOperator,
  registerFromInvitation,
  resetRateLimits,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

const invite = (
  cookie: string | undefined,
  organizationId: string,
  person: { email: string; role: string },
) =>
  pageRequest('/api/auth/organization/invite-member', {
    method: 'POST',
    ...(cookie ? { cookie } : {}),
    body: { ...person, organizationId },
  });

/** An organization with an owner, an admin and a member, each signed in. */
const team = async (label: string) => {
  const owner = await signUpAs(`invite-${label}-owner-${suffix}@example.test`, `${label}-owner`);
  const organization = await createOrganizationFor(
    owner.user.id,
    `Invite ${label} ${suffix}`,
    `invite-${label}-${suffix}`,
  );
  const joined = async (role: 'admin' | 'member') => {
    const email = `invite-${label}-${role}-${suffix}@example.test`;
    const { invitation } = await inviteWithOperator(organization.id, email, role);
    const user = await registerFromInvitation(invitation.id, `${label}-${role}`);
    expect(user.user.email).toBe(email);
    return signInForPage(email);
  };
  return {
    organization,
    ownerCookie: await signInForPage(owner.user.email),
    adminCookie: await joined('admin'),
    memberCookie: await joined('member'),
  };
};

test.skipIf(!dbUrl)('only an owner or admin can invite, and never as owner', async () => {
  const { db } = fixture();
  const { organization, ownerCookie, adminCookie, memberCookie } = await team('who');
  const other = await team('who-other');
  const email = `invite-who-new-${suffix}@example.test`;
  await resetRateLimits();

  const results = {
    signedOut: await invite(undefined, organization.id, { email, role: 'member' }),
    member: await invite(memberCookie, organization.id, { email, role: 'member' }),
    otherOrganizationAdmin: await invite(other.adminCookie, organization.id, {
      email,
      role: 'member',
    }),
    adminAsOwner: await invite(adminCookie, organization.id, { email, role: 'owner' }),
    foreignOrigin: await pageRequest('/api/auth/organization/invite-member', {
      method: 'POST',
      cookie: ownerCookie,
      origin: 'https://attacker.example',
      body: { email, role: 'member', organizationId: organization.id },
    }),
  };
  expect(
    Object.fromEntries(Object.entries(results).map(([key, value]) => [key, value.status])),
  ).toStrictEqual({
    signedOut: 401,
    member: 403,
    otherOrganizationAdmin: 400,
    adminAsOwner: 403,
    foreignOrigin: 403,
  });
  const stored = await db.execute(sql`SELECT id FROM auth.invitation WHERE email = ${email}`);
  expect(stored.rows).toStrictEqual([]);

  expect((await invite(adminCookie, organization.id, { email, role: 'admin' })).status).toBe(200);
});

test.skipIf(!dbUrl)(
  'the form link works like the operator link: 48 hours, replaced by a re-invite',
  async () => {
    const { db } = fixture();
    const { organization, ownerCookie } = await team('link');
    const email = `invite-link-new-${suffix}@example.test`;
    await resetRateLimits();

    const first = pageInvitationSchema.parse(
      (await invite(ownerCookie, organization.id, { email, role: 'member' })).body,
    );
    const hours = (new Date(first.expiresAt).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(47.9);
    expect(hours).toBeLessThanOrEqual(48);

    const second = pageInvitationSchema.parse(
      (await invite(ownerCookie, organization.id, { email, role: 'admin' })).body,
    );
    const statuses = await db.execute<{ id: string; status: string }>(
      sql`SELECT id, status FROM auth.invitation WHERE email = ${email} ORDER BY created_at`,
    );
    expect(statuses.rows).toStrictEqual([
      { id: first.id, status: 'canceled' },
      { id: second.id, status: 'pending' },
    ]);

    const oldLink = await pageRequest('/api/auth/invitation/register', {
      method: 'POST',
      body: { invitationId: first.id, name: 'Late', password: 'correct horse battery staple' },
    });
    expect(oldLink.status).not.toBe(200);

    const registered = await registerFromInvitation(second.id, 'link-new');
    const member = await db.execute<{ role: string }>(
      sql`SELECT role FROM auth.member WHERE organization_id = ${organization.id} AND user_id = ${registered.user.id}`,
    );
    expect(member.rows).toStrictEqual([{ role: 'admin' }]);

    const again = await invite(ownerCookie, organization.id, { email, role: 'member' });
    expect({
      status: again.status,
      code: errorResponseSchema.parse(again.body).code,
    }).toStrictEqual({ status: 400, code: 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION' });
  },
);
