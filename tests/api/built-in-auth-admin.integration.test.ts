import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { v4 as uuid } from 'uuid';
import {
  adminCreateOutputSchema,
  errorResponseSchema,
  invitationResponseSchema,
} from './built-in-auth.schema.ts';
import { ORG_NOT_SELECTED } from '../../apps/api/src/auth/built-in/index.ts';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  suffix,
  fixture,
  post,
  resetRateLimits,
  signUpAs,
  signUp,
  createOrganizationFor,
  adminEnv,
  adminOutput,
  expectAdminError,
  tokenFromLink,
  resetPasswordWith,
  setActiveOrganization,
  activeRole,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)(
  'an owner invites by API and only the invited email accepts into the organization',
  async () => {
    const { builtInAuth } = fixture();
    const owner = await signUp('invite-owner');
    const org = await createOrganizationFor(
      owner.user.id,
      `Found230c Invite ${suffix}`,
      `found230c-invite-${suffix}`,
    );
    await setActiveOrganization(owner.token, org.id);

    const inviteeEmail = `found230c-invitee-${suffix}@example.test`;
    const invited = await post(
      'organization/invite-member',
      { organizationId: org.id, email: inviteeEmail, role: 'member' },
      { token: owner.token },
    );
    expect({ status: invited.status }).toStrictEqual({ status: 200 });
    const invitation = invitationResponseSchema.parse(invited.body);
    expect(invitation.email).toBe(inviteeEmail);

    const stranger = await signUp('invite-stranger');
    const refused = await post(
      'organization/accept-invitation',
      { invitationId: invitation.id },
      { token: stranger.token },
    );
    expect({
      status: refused.status,
      code: errorResponseSchema.parse(refused.body).code,
    }).toStrictEqual({ status: 403, code: 'YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION' });

    const invitee = await signUpAs(inviteeEmail, 'invitee');
    const accepted = await post(
      'organization/accept-invitation',
      { invitationId: invitation.id },
      { token: invitee.token },
    );
    expect({ status: accepted.status }).toStrictEqual({ status: 200 });

    const principal = await builtInAuth.resolvePrincipal(
      new Headers({ authorization: `Bearer ${invitee.token}` }),
    );
    expect(principal).toStrictEqual({
      actor: { kind: 'user', id: invitee.user.id },
      org_id: org.id,
      organization_name: org.name,
    });
    expect(await activeRole(invitee.token)).toStrictEqual({
      status: 200,
      body: { role: 'member' },
    });
  },
);

test.skipIf(!dbUrl)(
  'a member cannot invite or remove anyone, and removal revokes the principal',
  async () => {
    const { builtInAuth } = fixture();
    const owner = await signUp('limit-owner');
    const org = await createOrganizationFor(
      owner.user.id,
      `Found230c Limits ${suffix}`,
      `found230c-limits-${suffix}`,
    );
    await setActiveOrganization(owner.token, org.id);

    const inviteMember = async (email: string) =>
      invitationResponseSchema.parse(
        (
          await post(
            'organization/invite-member',
            { organizationId: org.id, email, role: 'member' },
            { token: owner.token },
          )
        ).body,
      );
    const memberEmail = `found230c-member-${suffix}@example.test`;
    const otherEmail = `found230c-other-member-${suffix}@example.test`;
    const invited = await inviteMember(memberEmail);
    const otherInvited = await inviteMember(otherEmail);
    const member = await signUpAs(memberEmail, 'limit-member');
    const other = await signUpAs(otherEmail, 'other-member');
    for (const [user, invitation] of [
      [member, invited],
      [other, otherInvited],
    ] as const) {
      const accepted = await post(
        'organization/accept-invitation',
        { invitationId: invitation.id },
        { token: user.token },
      );
      expect({ status: accepted.status }).toStrictEqual({ status: 200 });
    }

    const memberInvite = await post(
      'organization/invite-member',
      { organizationId: org.id, email: `found230c-other-${suffix}@example.test`, role: 'member' },
      { token: member.token },
    );
    expect({
      status: memberInvite.status,
      code: errorResponseSchema.parse(memberInvite.body).code,
    }).toStrictEqual({
      status: 403,
      code: 'YOU_ARE_NOT_ALLOWED_TO_INVITE_USERS_TO_THIS_ORGANIZATION',
    });

    const memberRemove = await post(
      'organization/remove-member',
      { memberIdOrEmail: otherEmail, organizationId: org.id },
      { token: member.token },
    );
    // Better Auth 1.7.28 answers this permission failure with 401, not 403.
    expect({
      status: memberRemove.status,
      code: errorResponseSchema.parse(memberRemove.body).code,
    }).toStrictEqual({ status: 401, code: 'YOU_ARE_NOT_ALLOWED_TO_DELETE_THIS_MEMBER' });

    // The member resolves before removal and is refused after it.
    expect(
      await builtInAuth.resolvePrincipal(new Headers({ authorization: `Bearer ${member.token}` })),
    ).toStrictEqual({
      actor: { kind: 'user', id: member.user.id },
      org_id: org.id,
      organization_name: org.name,
    });

    const removed = await post(
      'organization/remove-member',
      { memberIdOrEmail: memberEmail, organizationId: org.id },
      { token: owner.token },
    );
    expect({ status: removed.status }).toStrictEqual({ status: 200 });

    await expect(
      builtInAuth.resolvePrincipal(new Headers({ authorization: `Bearer ${member.token}` })),
    ).rejects.toMatchObject({ status: 403, code: ORG_NOT_SELECTED });
  },
);

test.skipIf(!dbUrl)(
  'create-admin is idempotent and both links set a password that can sign in',
  async () => {
    const { db } = fixture();
    const email = `found230c-admin-${suffix}@example.test`;
    const organizationName = `Found230c Admin ${suffix}`;
    const command = [
      'create-admin',
      '--email',
      email,
      '--name',
      'Operator Admin',
      '--org',
      organizationName,
    ];

    const first = adminOutput(adminCreateOutputSchema, await runAuthAdmin(command, adminEnv()));
    const second = adminOutput(adminCreateOutputSchema, await runAuthAdmin(command, adminEnv()));
    expect(second.organization.id).toBe(first.organization.id);
    expect(second.user.id).toBe(first.user.id);
    expect({ ...second.membership }).toStrictEqual({ role: 'owner' });
    expect(first.setPasswordUrl).not.toBe(second.setPasswordUrl);

    const users = await db.execute<{ count: number; email: string }>(
      sql`SELECT count(*)::int AS count, min(email) AS email FROM auth."user" WHERE email = ${email}`,
    );
    expect(users.rows).toStrictEqual([{ count: 1, email }]);
    const organizations = await db.execute<{ count: number; id: string }>(
      sql`SELECT count(*)::int AS count, min(id::text) AS id FROM auth.organization WHERE slug = ${first.organization.slug}`,
    );
    expect(organizations.rows).toStrictEqual([{ count: 1, id: first.organization.id }]);
    const linked = await db.execute<{ count: number; name: string }>(
      sql`SELECT count(*)::int AS count, min(a.name) AS name FROM malm.organizations o
        JOIN auth.organization a ON a.id = o.id WHERE o.id = ${first.organization.id}::uuid`,
    );
    expect(linked.rows).toStrictEqual([{ count: 1, name: organizationName }]);
    const membership = await db.execute<{ role: string }>(
      sql`SELECT role FROM auth.member WHERE organization_id = ${first.organization.id}`,
    );
    expect(membership.rows).toStrictEqual([{ role: 'owner' }]);

    const firstReset = await resetPasswordWith(
      tokenFromLink(first.setPasswordUrl),
      'operator-chosen-password',
    );
    expect({ status: firstReset.status }).toStrictEqual({ status: 200 });
    await resetRateLimits();
    const signedIn = await post('sign-in/email', { email, password: 'operator-chosen-password' });
    expect({ status: signedIn.status }).toStrictEqual({ status: 200 });

    const secondReset = await resetPasswordWith(
      tokenFromLink(second.setPasswordUrl),
      'operator-second-password',
    );
    expect({ status: secondReset.status }).toStrictEqual({ status: 200 });
    await resetRateLimits();
    const resigned = await post('sign-in/email', { email, password: 'operator-second-password' });
    expect({ status: resigned.status }).toStrictEqual({ status: 200 });
  },
);

test.skipIf(!dbUrl)(
  'create-admin refuses an email that already has a user and creates no organization',
  async () => {
    const { db } = fixture();
    const email = `found230c-outsider-${suffix}@example.test`;
    await signUpAs(email, 'outsider');
    const organizationName = `Found230c Outsider ${suffix}`;

    expectAdminError(
      await runAuthAdmin(
        ['create-admin', '--email', email, '--name', 'Outsider', '--org', organizationName],
        adminEnv(),
      ),
      'USER_EXISTS',
      `The email ${email} already has a user; run create-admin only for a new address.`,
    );

    const organizations = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth.organization WHERE name = ${organizationName}`,
    );
    expect(organizations.rows).toStrictEqual([{ count: 0 }]);
    const memberships = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth.member WHERE user_id = (SELECT id FROM auth."user" WHERE email = ${email})`,
    );
    expect(memberships.rows).toStrictEqual([{ count: 0 }]);
  },
);

test.skipIf(!dbUrl)('create-admin resumes a run interrupted after creating the user', async () => {
  const { db } = fixture();
  const email = `found230c-resume-${suffix}@example.test`;
  const organizationName = `Found230c Resume ${suffix}`;
  const orphanId = uuid();
  await db.execute(
    sql`INSERT INTO auth."user" (id, name, email) VALUES (${orphanId}, 'Interrupted', ${email})`,
  );

  const created = adminOutput(
    adminCreateOutputSchema,
    await runAuthAdmin(
      ['create-admin', '--email', email, '--name', 'Interrupted', '--org', organizationName],
      adminEnv(),
    ),
  );

  expect({ user: created.user.id, ...created.membership }).toStrictEqual({
    user: orphanId,
    role: 'owner',
  });
});

test.skipIf(!dbUrl)(
  'create-admin refuses a second user for an existing organization name',
  async () => {
    const { db } = fixture();
    const ownerEmail = `found230c-owned-owner-${suffix}@example.test`;
    const otherEmail = `found230c-owned-other-${suffix}@example.test`;
    const organizationName = `Found230c Owned ${suffix}`;
    adminOutput(
      adminCreateOutputSchema,
      await runAuthAdmin(
        ['create-admin', '--email', ownerEmail, '--name', 'Owner', '--org', organizationName],
        adminEnv(),
      ),
    );

    expectAdminError(
      await runAuthAdmin(
        ['create-admin', '--email', otherEmail, '--name', 'Other', '--org', organizationName],
        adminEnv(),
      ),
      'ORGANIZATION_EXISTS',
      `The organization ${organizationName} already exists; invite ${otherEmail} instead.`,
    );

    const organizations = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth.organization WHERE name = ${organizationName}`,
    );
    expect(organizations.rows).toStrictEqual([{ count: 1 }]);
    const memberships = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth.member WHERE organization_id = (SELECT id FROM auth.organization WHERE name = ${organizationName})`,
    );
    expect(memberships.rows).toStrictEqual([{ count: 1 }]);
  },
);

test.skipIf(!dbUrl)('create-admin reports a slug conflict for a different name', async () => {
  const { db } = fixture();
  const ownerEmail = `found230c-slug-owner-${suffix}@example.test`;
  const otherEmail = `found230c-slug-other-${suffix}@example.test`;
  const organizationName = `Found230c Slug ${suffix}`;
  const created = adminOutput(
    adminCreateOutputSchema,
    await runAuthAdmin(
      ['create-admin', '--email', ownerEmail, '--name', 'Owner', '--org', organizationName],
      adminEnv(),
    ),
  );

  expectAdminError(
    await runAuthAdmin(
      ['create-admin', '--email', otherEmail, '--name', 'Other', '--org', `${organizationName}!`],
      adminEnv(),
    ),
    'ORGANIZATION_SLUG_CONFLICT',
    `The slug ${created.organization.slug} already belongs to ${organizationName}.`,
  );

  const users = await db.execute<{ count: number }>(
    sql`SELECT count(*)::int AS count FROM auth."user" WHERE email = ${otherEmail}`,
  );
  expect(users.rows).toStrictEqual([{ count: 0 }]);
});

test.skipIf(!dbUrl)('create-admin takes an explicit slug for a name without one', async () => {
  const email = `found230c-custom-slug-${suffix}@example.test`;
  const slug = `found230c-tokyo-${suffix}`;
  const created = adminOutput(
    adminCreateOutputSchema,
    await runAuthAdmin(
      [
        'create-admin',
        '--email',
        email,
        '--name',
        'Ada Admin',
        '--org',
        `Found230c 東京 ${suffix}`,
        '--slug',
        slug,
      ],
      adminEnv(),
    ),
  );
  expect(created.organization.slug).toBe(slug);
});
