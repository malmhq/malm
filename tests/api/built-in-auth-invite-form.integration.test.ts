import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  errorResponseSchema,
  pageInvitationSchema,
  pagePendingInvitationListSchema,
} from './built-in-auth.schema.ts';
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

test.skipIf(!dbUrl)(
  'simultaneous invitations for one email leave only the newest link, form and operator alike',
  async () => {
    const { db } = fixture();
    const { organization, ownerCookie } = await team('race');
    await resetRateLimits();
    for (let round = 0; round < 5; round++) {
      const email = `invite-race-${String(round)}-${suffix}@example.test`;
      await Promise.all([
        invite(ownerCookie, organization.id, { email, role: 'member' }),
        invite(ownerCookie, organization.id, { email, role: 'member' }),
        inviteWithOperator(organization.id, email),
        inviteWithOperator(organization.id, email),
      ]);
      const rows = await db.execute<{ id: string; status: string }>(
        sql`SELECT id, status FROM auth.invitation WHERE email = ${email} ORDER BY id`,
      );
      expect(rows.rows.filter((row) => row.status === 'pending')).toStrictEqual(
        rows.rows.slice(-1).filter((row) => row.status === 'pending'),
      );
      expect(rows.rows.filter((row) => row.status === 'pending')).toHaveLength(1);
    }
  },
);

test.skipIf(!dbUrl)('cancel refuses an invitation that is not pending', async () => {
  const { db } = fixture();
  const { organization, ownerCookie } = await team('cancel');
  const email = `invite-cancel-new-${suffix}@example.test`;
  await resetRateLimits();
  const sent = pageInvitationSchema.parse(
    (await invite(ownerCookie, organization.id, { email, role: 'member' })).body,
  );
  await registerFromInvitation(sent.id, 'cancel-new');
  const cancel = await pageRequest('/api/auth/organization/cancel-invitation', {
    method: 'POST',
    cookie: ownerCookie,
    body: { invitationId: sent.id },
  });
  expect({
    status: cancel.status,
    code: errorResponseSchema.parse(cancel.body).code,
  }).toStrictEqual({ status: 400, code: 'INVITATION_NOT_PENDING' });
  const stored = await db.execute(sql`SELECT status FROM auth.invitation WHERE id = ${sent.id}`);
  expect(stored.rows).toStrictEqual([{ status: 'accepted' }]);
});

test.skipIf(!dbUrl)(
  'the pending list is newest first, pending and unexpired only, and has no 100 row cap',
  async () => {
    const { db } = fixture();
    const { organization, ownerCookie, memberCookie } = await team('list');
    const owner = await db.execute<{ id: string }>(
      sql`SELECT user_id AS id FROM auth.member WHERE organization_id = ${organization.id} AND role = 'owner'`,
    );
    const inviter = owner.rows[0]?.id;
    expect.assert(inviter);
    await db.execute(sql`
      INSERT INTO auth.invitation (id, organization_id, email, role, status, expires_at, inviter_id)
      SELECT uuidv7(), ${organization.id}::uuid, 'list-' || n || '@example.test', 'member',
        CASE WHEN n = 1 THEN 'canceled' ELSE 'pending' END,
        now() + CASE WHEN n = 2 THEN interval '-1 hour' ELSE interval '1 hour' END, ${inviter}::uuid
      FROM generate_series(1, 150) AS n`);
    const path = `/api/auth/malm/organization/pending-invitations?organizationId=${encodeURIComponent(organization.id)}`;
    const listed = await pageRequest(path, { cookie: ownerCookie });
    const ids = pagePendingInvitationListSchema.parse(listed.body).map((item) => item.id);
    expect(listed.status).toBe(200);
    expect(ids).toHaveLength(148);
    expect(ids).toStrictEqual([...ids].sort().reverse());
    const asMember = await pageRequest(path, { cookie: memberCookie });
    expect(asMember.status).toBe(200);
    expect(asMember.body).toStrictEqual(
      pagePendingInvitationListSchema.parse(listed.body).map(({ email, role, createdAt }) => ({
        email,
        role,
        createdAt,
      })),
    );
    const outsider = await team('list-outsider');
    expect((await pageRequest(path, { cookie: outsider.ownerCookie })).status).toBe(403);
    expect((await pageRequest(path)).status).toBe(401);
    expect(
      (
        await pageRequest('/api/auth/malm/organization/pending-invitations?organizationId=abc', {
          cookie: ownerCookie,
        })
      ).status,
    ).toBe(400);
  },
);

test.skipIf(!dbUrl)(
  'an admin never sees the link of an invitation that makes an owner',
  async () => {
    const { organization, ownerCookie, adminCookie } = await team('owner-link');
    await resetRateLimits();
    const sent = await Promise.all(
      ['owner', 'admin,owner', 'member'].map(async (role, index) =>
        pageInvitationSchema.parse(
          (
            await invite(ownerCookie, organization.id, {
              email: `invite-owner-link-${String(index)}-${suffix}@example.test`,
              role,
            })
          ).body,
        ),
      ),
    );
    const listed = async (cookie: string) => {
      const response = await pageRequest(
        `/api/auth/malm/organization/pending-invitations?organizationId=${encodeURIComponent(organization.id)}`,
        { cookie },
      );
      expect(response.status).toBe(200);
      return pagePendingInvitationListSchema
        .parse(response.body)
        .map((item) => item.id)
        .sort();
    };
    const [owner, adminOwner, member] = sent.map((item) => item.id);
    expect({ owner: await listed(ownerCookie), admin: await listed(adminCookie) }).toStrictEqual({
      owner: [owner, adminOwner, member].sort(),
      admin: [member],
    });
  },
);

test.skipIf(!dbUrl)('the 51st invitation in a day is refused with 429', async () => {
  const { organization, ownerCookie } = await team('cap');
  await resetRateLimits();
  const statuses: number[] = [];
  for (let n = 0; n < 51; n++) {
    const sent = await invite(ownerCookie, organization.id, {
      email: `invite-cap-${String(n)}-${suffix}@example.test`,
      role: 'member',
    });
    statuses.push(sent.status);
  }
  expect(statuses.slice(0, 50)).toStrictEqual(Array(50).fill(200));
  expect(statuses[50]).toBe(429);
});

test.skipIf(!dbUrl)(
  'a member cannot cancel or change roles, and the only owner cannot be removed or demoted',
  async () => {
    const { db } = fixture();
    const { organization, ownerCookie, adminCookie, memberCookie } = await team('guard');
    await resetRateLimits();
    const sent = pageInvitationSchema.parse(
      (
        await invite(ownerCookie, organization.id, {
          email: `invite-guard-new-${suffix}@example.test`,
          role: 'member',
        })
      ).body,
    );
    const roles = async () =>
      (
        await db.execute<{ id: string; role: string }>(
          sql`SELECT id, role FROM auth.member WHERE organization_id = ${organization.id} ORDER BY role`,
        )
      ).rows;
    const before = await roles();
    const [admin, member, owner] = before;
    expect.assert(admin && member && owner);
    const post = async (path: string, cookie: string, body: Record<string, string>) => {
      const response = await pageRequest(`/api/auth/organization/${path}`, {
        method: 'POST',
        cookie,
        body: { ...body, organizationId: organization.id },
      });
      return { status: response.status, code: errorResponseSchema.parse(response.body).code };
    };

    expect({
      cancel: await post('cancel-invitation', memberCookie, { invitationId: sent.id }),
      promoteSelf: await post('update-member-role', memberCookie, {
        memberId: member.id,
        role: 'admin',
      }),
      demoteAdmin: await post('update-member-role', memberCookie, {
        memberId: admin.id,
        role: 'member',
      }),
      adminDemotesOwner: await post('update-member-role', adminCookie, {
        memberId: owner.id,
        role: 'member',
      }),
      adminRemovesOwner: await post('remove-member', adminCookie, { memberIdOrEmail: owner.id }),
      ownerDemotesSelf: await post('update-member-role', ownerCookie, {
        memberId: owner.id,
        role: 'member',
      }),
      ownerRemovesSelf: await post('remove-member', ownerCookie, { memberIdOrEmail: owner.id }),
    }).toStrictEqual({
      cancel: { status: 403, code: 'YOU_ARE_NOT_ALLOWED_TO_CANCEL_THIS_INVITATION' },
      promoteSelf: { status: 403, code: 'YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER' },
      demoteAdmin: { status: 403, code: 'YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER' },
      adminDemotesOwner: { status: 403, code: 'YOU_ARE_NOT_ALLOWED_TO_UPDATE_THIS_MEMBER' },
      adminRemovesOwner: {
        status: 400,
        code: 'YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER',
      },
      ownerDemotesSelf: { status: 400, code: 'YOU_CANNOT_LEAVE_THE_ORGANIZATION_WITHOUT_AN_OWNER' },
      ownerRemovesSelf: {
        status: 400,
        code: 'YOU_CANNOT_LEAVE_THE_ORGANIZATION_AS_THE_ONLY_OWNER',
      },
    });

    expect(await roles()).toStrictEqual(before);
    const stored = await db.execute(sql`SELECT status FROM auth.invitation WHERE id = ${sent.id}`);
    expect(stored.rows).toStrictEqual([{ status: 'pending' }]);
  },
);
