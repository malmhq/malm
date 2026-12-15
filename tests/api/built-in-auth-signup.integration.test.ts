import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import { errorResponseSchema, signUpResponseSchema } from './built-in-auth.schema.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  suffix,
  fixture,
  resetRateLimits,
  signUpAs,
  createOrganizationFor,
  pageRequest,
  signInForPage,
  inviteWithOperator,
  registerFromInvitation,
  acceptForPage,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)('accepting an invitation twice creates exactly one user', async () => {
  const { db } = fixture();
  const owner = await signUpAs(`found302-twice-owner-${suffix}@example.test`, 'twice-owner');
  const organization = await createOrganizationFor(
    owner.user.id,
    `Found302 Twice ${suffix}`,
    `found302-twice-${suffix}`,
  );
  const email = `found302-twice-invitee-${suffix}@example.test`;
  const invitation = await inviteWithOperator(organization.id, email);

  const first = await registerFromInvitation(invitation.invitation.id, 'twice-invitee');
  expect(first.user.email).toBe(email);
  const second = await pageRequest('/api/auth/invitation/register', {
    method: 'POST',
    body: {
      invitationId: invitation.invitation.id,
      name: 'Twice',
      password: 'correct horse battery staple',
    },
  });
  expect({ status: second.status, body: second.body }).toStrictEqual({
    status: 400,
    body: { message: 'Invitation not found', code: 'INVITATION_NOT_FOUND' },
  });

  const users = await db.execute<{ count: number }>(
    sql`SELECT count(*)::int AS count FROM auth."user" WHERE email = ${email}`,
  );
  expect(users.rows).toStrictEqual([{ count: 1 }]);
});

test.skipIf(!dbUrl)(
  'two concurrent accepts of one invitation create exactly one user',
  async () => {
    const { db } = fixture();
    const owner = await signUpAs(
      `found302-concurrent-owner-${suffix}@example.test`,
      'concurrent-owner',
    );
    const organization = await createOrganizationFor(
      owner.user.id,
      `Found302 Concurrent ${suffix}`,
      `found302-concurrent-${suffix}`,
    );
    const email = `found302-concurrent-invitee-${suffix}@example.test`;
    const invitation = await inviteWithOperator(organization.id, email);
    await resetRateLimits();
    const responses = await Promise.all([
      pageRequest('/api/auth/invitation/register', {
        method: 'POST',
        body: {
          invitationId: invitation.invitation.id,
          name: 'C1',
          password: 'correct horse battery staple',
        },
      }),
      pageRequest('/api/auth/invitation/register', {
        method: 'POST',
        body: {
          invitationId: invitation.invitation.id,
          name: 'C2',
          password: 'correct horse battery staple',
        },
      }),
    ]);
    expect(responses.map((response) => response.status).sort()).toStrictEqual([200, 400]);
    const users = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth."user" WHERE email = ${email}`,
    );
    expect(users.rows).toStrictEqual([{ count: 1 }]);
  },
);

test.skipIf(!dbUrl)(
  'two concurrent registrations of different invitations for one email keep one account',
  async () => {
    const { db } = fixture();
    const ownerA = await signUpAs(`found302-race-a-owner-${suffix}@example.test`, 'race-a-owner');
    const ownerB = await signUpAs(`found302-race-b-owner-${suffix}@example.test`, 'race-b-owner');
    const orgA = await createOrganizationFor(
      ownerA.user.id,
      `Found302 Race A ${suffix}`,
      `found302-race-a-${suffix}`,
    );
    const orgB = await createOrganizationFor(
      ownerB.user.id,
      `Found302 Race B ${suffix}`,
      `found302-race-b-${suffix}`,
    );
    const email = `found302-race-invitee-${suffix}@example.test`;
    const invitationA = await inviteWithOperator(orgA.id, email);
    const invitationB = await inviteWithOperator(orgB.id, email);

    await resetRateLimits();
    const [responseA, responseB] = await Promise.all([
      pageRequest('/api/auth/invitation/register', {
        method: 'POST',
        body: {
          invitationId: invitationA.invitation.id,
          name: 'Race A',
          password: 'correct horse battery staple',
        },
      }),
      pageRequest('/api/auth/invitation/register', {
        method: 'POST',
        body: {
          invitationId: invitationB.invitation.id,
          name: 'Race B',
          password: 'correct horse battery staple',
        },
      }),
    ]);

    expect([responseA.status, responseB.status].sort()).toStrictEqual([200, 422]);
    const [winner, loser] =
      responseA.status === 200 ? [responseA, responseB] : [responseB, responseA];
    expect({ code: errorResponseSchema.parse(loser.body).code }).toStrictEqual({
      code: 'ACCOUNT_ALREADY_EXISTS',
    });
    expect(signUpResponseSchema.parse(winner.body).user.email).toBe(email);

    const users = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth."user" WHERE email = ${email}`,
    );
    expect(users.rows).toStrictEqual([{ count: 1 }]);

    // The winning invitation is accepted; the losing one is still pending.
    const winnerInvitationId =
      responseA.status === 200 ? invitationA.invitation.id : invitationB.invitation.id;
    const loserInvitationId =
      responseA.status === 200 ? invitationB.invitation.id : invitationA.invitation.id;
    const winnerRow = await db.execute<{ status: string }>(
      sql`SELECT status FROM auth.invitation WHERE id = ${winnerInvitationId}`,
    );
    expect(winnerRow.rows).toStrictEqual([{ status: 'accepted' }]);
    const loserRow = await db.execute<{ status: string }>(
      sql`SELECT status FROM auth.invitation WHERE id = ${loserInvitationId}`,
    );
    expect(loserRow.rows).toStrictEqual([{ status: 'pending' }]);
  },
);

test.skipIf(!dbUrl)(
  'an invitation for an email with an account is refused and sign-in accepts instead',
  async () => {
    const { db, builtInAuth } = fixture();
    const owner = await signUpAs(
      `found302-existing-owner-${suffix}@example.test`,
      'existing-owner',
    );
    const organization = await createOrganizationFor(
      owner.user.id,
      `Found302 Existing ${suffix}`,
      `found302-existing-${suffix}`,
    );
    const email = `found302-existing-invitee-${suffix}@example.test`;
    const invitee = await signUpAs(email, 'existing-invitee');
    const invitation = await inviteWithOperator(organization.id, email);

    const refused = await pageRequest('/api/auth/invitation/register', {
      method: 'POST',
      body: {
        invitationId: invitation.invitation.id,
        name: 'Existing',
        password: 'correct horse battery staple',
      },
    });
    expect({ status: refused.status, body: refused.body }).toStrictEqual({
      status: 422,
      body: {
        message:
          'An account already exists for this email. Sign in and accept the invitation instead.',
        code: 'ACCOUNT_ALREADY_EXISTS',
      },
    });
    const users = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth."user" WHERE email = ${email}`,
    );
    expect(users.rows).toStrictEqual([{ count: 1 }]);

    const cookie = await signInForPage(email);
    const accepted = await acceptForPage(invitation.invitation.id, cookie);
    expect({ status: accepted.status }).toStrictEqual({ status: 200 });
    const afterUsers = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth."user" WHERE email = ${email}`,
    );
    expect(afterUsers.rows).toStrictEqual([{ count: 1 }]);
    await expect(builtInAuth.resolvePrincipal(new Headers({ cookie }))).resolves.toStrictEqual({
      actor: { kind: 'user', id: invitee.user.id },
      org_id: organization.id,
      organization_name: organization.name,
    });
  },
);
