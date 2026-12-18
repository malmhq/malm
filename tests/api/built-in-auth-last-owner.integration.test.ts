import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { errorResponseSchema } from './built-in-auth.schema.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  suffix,
  fixture,
  signUp,
  createOrganizationFor,
  pageRequest,
  signInForPage,
  inviteWithOperator,
  registerFromInvitation,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

const twoOwners = async (label: string) => {
  const { db } = fixture();
  const first = await signUp(`${label}-first`);
  const organization = await createOrganizationFor(
    first.user.id,
    `Found230 ${label} ${suffix}`,
    `found230-${label}-${suffix}`,
  );
  const email = `${label}-second-${suffix}@example.test`;
  const { invitation } = await inviteWithOperator(organization.id, email, 'admin');
  const second = await registerFromInvitation(invitation.id, `${label}-second`);
  await db.execute(
    sql`UPDATE auth.member SET role = 'owner' WHERE organization_id = ${organization.id}`,
  );
  const members = await db.execute<{ id: string; user_id: string }>(
    sql`SELECT id, user_id FROM auth.member WHERE organization_id = ${organization.id}`,
  );
  const memberOf = (userId: string) => {
    const row = members.rows.find((member) => member.user_id === userId);
    expect.assert(row);
    return row.id;
  };
  const owners = async () =>
    (
      await db.execute<{ id: string }>(
        sql`SELECT id FROM auth.member WHERE organization_id = ${organization.id} AND role = 'owner'`,
      )
    ).rows.length;
  return {
    organization,
    owners,
    a: {
      cookie: await signInForPage(first.user.email),
      memberId: memberOf(first.user.id),
      userId: first.user.id,
    },
    b: {
      cookie: await signInForPage(email),
      memberId: memberOf(second.user.id),
      userId: second.user.id,
    },
  };
};

test.skipIf(!dbUrl)(
  'two owners cannot demote each other into an ownerless organization',
  async () => {
    const { db } = fixture();
    const { organization, owners, a, b } = await twoOwners('demote');
    const demote = (by: typeof a, target: typeof a) =>
      pageRequest('/api/auth/organization/update-member-role', {
        method: 'POST',
        cookie: by.cookie,
        body: { memberId: target.memberId, role: 'member', organizationId: organization.id },
      });
    for (let round = 0; round < 8; round += 1) {
      await db.execute(
        sql`UPDATE auth.member SET role = 'owner' WHERE organization_id = ${organization.id}`,
      );
      const results = await Promise.all([demote(a, b), demote(b, a)]);
      expect(await owners()).toBeGreaterThanOrEqual(1);
      for (const result of results) {
        expect(result.status).toBeLessThan(500);
      }
    }
    // With another owner left a normal demotion still works.
    await db.execute(
      sql`UPDATE auth.member SET role = 'owner' WHERE organization_id = ${organization.id}`,
    );
    expect((await demote(a, b)).status).toBe(200);
    expect(await owners()).toBe(1);
    // Another owner's uncommitted demotion hides from Better Auth's own check; the database refuses.
    await db.execute(
      sql`UPDATE auth.member SET role = 'owner' WHERE organization_id = ${organization.id}`,
    );
    const other = await db.$client.connect();
    try {
      await other.query('BEGIN');
      await other.query(`UPDATE auth.member SET role = 'member' WHERE id = $1`, [b.memberId]);
      const racing = demote(a, a);
      await new Promise((resolve) => setTimeout(resolve, 300));
      await other.query('COMMIT');
      const last = await racing;
      expect({
        status: last.status,
        code: errorResponseSchema.parse(last.body).code,
      }).toStrictEqual({
        status: 409,
        code: 'LAST_OWNER',
      });
      expect(await owners()).toBe(1);
    } finally {
      other.release();
    }
  },
);

test.skipIf(!dbUrl)(
  'two owners cannot remove each other, and removing a non-owner works',
  async () => {
    const { db } = fixture();
    const { organization, owners, a, b } = await twoOwners('remove');
    const remove = (by: typeof a, target: typeof a) =>
      pageRequest('/api/auth/organization/remove-member', {
        method: 'POST',
        cookie: by.cookie,
        body: { memberIdOrEmail: target.memberId, organizationId: organization.id },
      });
    for (let round = 0; round < 8; round += 1) {
      const results = await Promise.all([remove(a, b), remove(b, a)]);
      expect(await owners()).toBeGreaterThanOrEqual(1);
      for (const result of results) {
        expect(result.status).toBeLessThan(500);
      }
      for (const member of [a, b]) {
        await db.execute(
          sql`INSERT INTO auth.member (id, organization_id, user_id, role, created_at)
          VALUES (${member.memberId}, ${organization.id}, ${member.userId}, 'owner', now())
          ON CONFLICT DO NOTHING`,
        );
      }
    }
    await db.execute(sql`UPDATE auth.member SET role = 'member' WHERE id = ${b.memberId}`);
    expect((await remove(a, b)).status).toBe(200);
  },
);

test.skipIf(!dbUrl)('deleting an organization still removes its owners', async () => {
  const { db } = fixture();
  const { organization } = await twoOwners('cascade');
  await db.execute(sql`DELETE FROM auth.organization WHERE id = ${organization.id}`);
  const rows = await db.execute(
    sql`SELECT 1 FROM auth.member WHERE organization_id = ${organization.id}`,
  );
  expect(rows.rows).toStrictEqual([]);
});

test.skipIf(!dbUrl)('the database serializes two owners changing each other at once', async () => {
  const { db } = fixture();
  const { owners, a, b } = await twoOwners('serial');
  const first = await db.$client.connect();
  const second = await db.$client.connect();
  try {
    await first.query('BEGIN');
    await first.query(`UPDATE auth.member SET role = 'member' WHERE id = $1`, [b.memberId]);
    await second.query('BEGIN');
    const blocked = second.query(`UPDATE auth.member SET role = 'member' WHERE id = $1`, [
      a.memberId,
    ]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await first.query('COMMIT');
    await expect(blocked).rejects.toThrow('LAST_OWNER');
    await second.query('ROLLBACK');
    expect(await owners()).toBe(1);
  } finally {
    first.release();
    second.release();
  }
});
