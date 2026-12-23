import { sql } from 'drizzle-orm';
import { expect, test } from 'vitest';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  createOrganizationFor,
  fixture,
  post,
  signUp,
  suffix,
  useBuiltInAuthServer,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)(
  'owners and admins change the name and company email joining, nothing else, and members cannot',
  async () => {
    const { db, builtInAuth } = fixture();
    const owner = await signUp('rename-owner');
    const organization = await createOrganizationFor(
      owner.user.id,
      `Rename ${suffix}`,
      `rename-${suffix}`,
    );
    // The server-side create the operator uses, which runs the same hook as the HTTP route.
    for (const extra of [{ logo: 'organization-logos/chosen' }, { metadata: { plan: 'free' } }]) {
      await expect(
        builtInAuth.auth.api.createOrganization({
          body: { name: 'Sneaky', slug: `sneaky-${suffix}`, userId: owner.user.id, ...extra },
        }),
      ).rejects.toMatchObject({ statusCode: 400 });
    }
    const join = async (role: 'admin' | 'member') => {
      const person = await signUp(`rename-${role}`);
      await builtInAuth.auth.api.addMember({
        body: { userId: person.user.id, organizationId: organization.id, role },
      });
      return person;
    };
    const admin = await join('admin');
    const member = await join('member');
    const update = async (token: string, data: Record<string, unknown>) =>
      (await post('organization/update', { organizationId: organization.id, data }, { token }))
        .status;

    expect({
      owner: await update(owner.token, { name: 'By owner' }),
      admin: await update(admin.token, { name: 'By admin' }),
      member: await update(member.token, { name: 'By member' }),
      joinByAdmin: await update(admin.token, { domainJoin: false }),
      joinByMember: await update(member.token, { domainJoin: true }),
      domain: await update(owner.token, { domain: 'taken-over.test' }),
      empty: await update(owner.token, { name: '   ' }),
      long: await update(owner.token, { name: 'a'.repeat(121) }),
      slug: await update(owner.token, { slug: 'taken-over' }),
      logo: await update(admin.token, { logo: 'javascript:alert(1)' }),
      metadata: await update(admin.token, { name: 'Sneaky', metadata: { plan: 'free' } }),
    }).toStrictEqual({
      owner: 200,
      admin: 200,
      member: 403,
      joinByAdmin: 200,
      joinByMember: 403,
      domain: 400,
      empty: 400,
      long: 400,
      slug: 400,
      logo: 400,
      metadata: 400,
    });
    const stored = await db.execute(
      sql`SELECT name, slug, logo, metadata, domain, domain_join FROM auth.organization WHERE id = ${organization.id}`,
    );
    expect(stored.rows).toStrictEqual([
      {
        name: 'By admin',
        slug: `rename-${suffix}`,
        logo: null,
        metadata: null,
        domain: null,
        domain_join: false,
      },
    ]);
  },
);
