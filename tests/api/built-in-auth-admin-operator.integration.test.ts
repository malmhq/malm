import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { sql } from 'drizzle-orm';
import type { z } from 'zod';
import {
  adminCreateOutputSchema,
  adminErrorSchema,
  adminInviteOutputSchema,
  adminResetOutputSchema,
  adminUnlockOutputSchema,
  errorResponseSchema,
  execFileFailureSchema,
} from './built-in-auth.schema.ts';
import { runAuthAdmin } from '../../apps/api/src/auth/built-in/admin.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  url,
  baseUrl,
  usage,
  suffix,
  origin,
  fixture,
  roleUrl,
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
  activeRole,
  badSignIn,
  goodSignIn,
  withoutOwnerGuard,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)(
  'the operator invite refuses an existing member and an organization without an inviter',
  async () => {
    const { db } = fixture();
    const ownerEmail = `found230c-invite-owner2-${suffix}@example.test`;
    const created = adminOutput(
      adminCreateOutputSchema,
      await runAuthAdmin(
        [
          'create-admin',
          '--email',
          ownerEmail,
          '--name',
          'Owner',
          '--org',
          `Found230c Refuse ${suffix}`,
        ],
        adminEnv(),
      ),
    );

    expectAdminError(
      await runAuthAdmin(
        ['invite', '--org', created.organization.slug, '--email', ownerEmail, '--role', 'member'],
        adminEnv(),
      ),
      'ALREADY_MEMBER',
      `${ownerEmail} already belongs to ${created.organization.name}.`,
    );

    const orphan = await signUp('orphan-org');
    const organization = await createOrganizationFor(
      orphan.user.id,
      `Found230c Orphan ${suffix}`,
      `found230c-orphan-${suffix}`,
    );
    await withoutOwnerGuard(
      sql`DELETE FROM auth.member WHERE organization_id = ${organization.id}`,
    );
    expectAdminError(
      await runAuthAdmin(
        [
          'invite',
          '--org',
          organization.id,
          '--email',
          `found230c-orphan-invitee-${suffix}@example.test`,
          '--role',
          'member',
        ],
        adminEnv(),
      ),
      'INVITER_NOT_FOUND',
      `${organization.name} has no owner or admin to attribute the invitation to.`,
    );
    const invitations = await db.execute<{ count: number }>(
      sql`SELECT count(*)::int AS count FROM auth.invitation WHERE organization_id = ${organization.id}`,
    );
    expect(invitations.rows).toStrictEqual([{ count: 0 }]);
  },
);

test.skipIf(!dbUrl)('operator commands reject unknown and duplicate flags', async () => {
  const { db } = fixture();
  const email = `found230c-flags-${suffix}@example.test`;
  await signUpAs(email, 'flags');
  expectAdminError(
    await runAuthAdmin(['unlock', '--email', email, '--password', 'x'], adminEnv()),
    'INVALID_ARGUMENTS',
    `Unknown flag: --password. ${usage}`,
  );
  expectAdminError(
    await runAuthAdmin(['unlock', '--email', email, '--email', email], adminEnv()),
    'INVALID_ARGUMENTS',
    `Flag --email appears more than once. ${usage}`,
  );
  expectAdminError(
    await runAuthAdmin(['unlock', '--email', email, '--command', 'reset-link'], adminEnv()),
    'INVALID_ARGUMENTS',
    `Unknown flag: --command. ${usage}`,
  );
  const lockout = await db.execute<{ count: number }>(
    sql`SELECT count(*)::int AS count FROM auth.account_lockout WHERE starts_with(normalized_email, ${`${email}\n`})`,
  );
  expect(lockout.rows).toStrictEqual([{ count: 0 }]);
});

test.skipIf(!dbUrl)(
  'the operator invites by CLI and the invitee accepts into the organization',
  async () => {
    const { db, builtInAuth } = fixture();
    const ownerEmail = `found230c-cli-owner-${suffix}@example.test`;
    const created = adminOutput(
      adminCreateOutputSchema,
      await runAuthAdmin(
        [
          'create-admin',
          '--email',
          ownerEmail,
          '--name',
          'CLI Owner',
          '--org',
          `Found230c CLI ${suffix}`,
        ],
        adminEnv(),
      ),
    );
    const inviteeEmail = `found230c-cli-invitee-${suffix}@example.test`;
    const invited = adminOutput(
      adminInviteOutputSchema,
      await runAuthAdmin(
        ['invite', '--org', created.organization.slug, '--email', inviteeEmail, '--role', 'admin'],
        adminEnv(),
      ),
    );
    expect(invited.organization).toStrictEqual(created.organization);
    expect(invited.invitation).toMatchObject({ email: inviteeEmail, role: 'admin' });
    expect(invited.acceptUrl).toBe(
      `${baseUrl}/accept-invitation?id=${encodeURIComponent(invited.invitation.id)}`,
    );

    // A re-invite creates a new id and cancels the old one, so a leaked id dies.
    const again = adminOutput(
      adminInviteOutputSchema,
      await runAuthAdmin(
        ['invite', '--org', created.organization.id, '--email', inviteeEmail, '--role', 'admin'],
        adminEnv(),
      ),
    );
    expect(again.invitation.id).not.toBe(invited.invitation.id);
    expect(again.acceptUrl).toBe(
      `${baseUrl}/accept-invitation?id=${encodeURIComponent(again.invitation.id)}`,
    );
    const previous = await db.execute<{ status: string }>(
      sql`SELECT status FROM auth.invitation WHERE id = ${invited.invitation.id}`,
    );
    expect(previous.rows).toStrictEqual([{ status: 'canceled' }]);

    const invitee = await signUpAs(inviteeEmail, 'cli-invitee');
    const stale = await post(
      'organization/accept-invitation',
      { invitationId: invited.invitation.id },
      { token: invitee.token },
    );
    expect({
      status: stale.status,
      code: errorResponseSchema.parse(stale.body).code,
    }).toStrictEqual({ status: 400, code: 'INVITATION_NOT_FOUND' });

    const accepted = await post(
      'organization/accept-invitation',
      { invitationId: again.invitation.id },
      { token: invitee.token },
    );
    expect({ status: accepted.status }).toStrictEqual({ status: 200 });
    expect(
      await builtInAuth.resolvePrincipal(new Headers({ authorization: `Bearer ${invitee.token}` })),
    ).toStrictEqual({
      actor: { kind: 'user', id: invitee.user.id },
      org_id: created.organization.id,
      organization_name: created.organization.name,
    });
    expect(await activeRole(invitee.token)).toStrictEqual({ status: 200, body: { role: 'admin' } });
  },
);

test.skipIf(!dbUrl)(
  'reset-link issues a working token, the old password stops working and older sessions end',
  async () => {
    const user = await signUp('reset-link');
    const sessionBefore = await fetch(`${origin}/api/auth/get-session`, {
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(await sessionBefore.json()).not.toBeNull();

    const reset = adminOutput(
      adminResetOutputSchema,
      await runAuthAdmin(['reset-link', '--email', user.user.email], adminEnv()),
    );
    expect(reset.email).toBe(user.user.email);
    expect(reset.resetUrl).toBe(
      `${baseUrl}/reset-password?token=${encodeURIComponent(tokenFromLink(reset.resetUrl))}`,
    );

    const token = tokenFromLink(reset.resetUrl);
    const { db: database } = fixture();
    // Stored only as base64url(SHA-256(identifier)), never as the token itself.
    const stored = await database.execute<{ identifier: string }>(
      sql`SELECT identifier FROM auth.verification WHERE identifier = ${createHash('sha256').update(`reset-password:${token}`).digest('base64url')} OR identifier LIKE ${`%${token}%`}`,
    );
    expect(stored.rows).toStrictEqual([
      {
        identifier: createHash('sha256').update(`reset-password:${token}`).digest('base64url'),
      },
    ]);

    const applied = await resetPasswordWith(token, 'freshly-reset-password');
    expect({ status: applied.status }).toStrictEqual({ status: 200 });
    const reused = await resetPasswordWith(token, 'reused-reset-password');
    expect({ status: reused.status }).toStrictEqual({ status: 400 });

    const sessionAfter = await fetch(`${origin}/api/auth/get-session`, {
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect({ status: sessionAfter.status, body: await sessionAfter.json() }).toStrictEqual({
      status: 200,
      body: null,
    });

    await resetRateLimits();
    const oldPassword = await post('sign-in/email', {
      email: user.user.email,
      password: 'correct horse battery staple',
    });
    expect({ status: oldPassword.status }).toStrictEqual({ status: 401 });
    await resetRateLimits();
    const newPassword = await post('sign-in/email', {
      email: user.user.email,
      password: 'freshly-reset-password',
    });
    expect({ status: newPassword.status }).toStrictEqual({ status: 200 });
  },
);

test.skipIf(!dbUrl)('browser password reset is disabled without a mail transport', async () => {
  const user = await signUp('browser-reset');
  await resetRateLimits();
  const response = await post('request-password-reset', { email: user.user.email });
  expect({
    status: response.status,
    code: errorResponseSchema.parse(response.body).code,
  }).toStrictEqual({ status: 400, code: 'RESET_PASSWORD_DISABLED' });
});

test.skipIf(!dbUrl)('unlock clears a lock created by five failed sign-ins', async () => {
  const user = await signUp('cli-unlock');
  for (let attempt = 0; attempt < 5; attempt += 1) {
    expect({ status: (await badSignIn(user.user.email)).status }).toStrictEqual({ status: 401 });
  }
  expect({ status: (await goodSignIn(user.user.email)).status }).toStrictEqual({ status: 423 });

  const unlocked = adminOutput(
    adminUnlockOutputSchema,
    await runAuthAdmin(['unlock', '--email', user.user.email], adminEnv()),
  );
  expect(unlocked).toStrictEqual({
    command: 'unlock',
    email: user.user.email,
    unlocked: true,
  });
  expect({ status: (await goodSignIn(user.user.email)).status }).toStrictEqual({ status: 200 });
});

test.skipIf(!dbUrl)('operator commands fail with stable codes and a non-zero exit', async () => {
  const unknownEmail = `found230c-missing-${suffix}@example.test`;
  expectAdminError(await runAuthAdmin([], {}), 'MISSING_COMMAND', usage);
  expectAdminError(
    await runAuthAdmin(['nonsense'], adminEnv()),
    'UNKNOWN_COMMAND',
    `Unknown command: nonsense. ${usage}`,
  );
  expectAdminError(
    await runAuthAdmin(
      ['create-admin', '--email', unknownEmail, '--name', 'Nobody', '--org', 'Nowhere'],
      {},
    ),
    'MISSING_ENV',
    'Set AUTH_DATABASE_URL, BETTER_AUTH_SECRET, BETTER_AUTH_URL to run the operator commands.',
  );
  expectAdminError(
    await runAuthAdmin(['unlock', '--email', unknownEmail], adminEnv(roleUrl(url, 'malm_api'))),
    'AUTH_ROLE_REQUIRED',
    'This service requires its restricted database role (malm_auth).',
  );
  expectAdminError(
    await runAuthAdmin(
      ['invite', '--org', `missing-${suffix}`, '--email', unknownEmail, '--role', 'member'],
      adminEnv(),
    ),
    'ORGANIZATION_NOT_FOUND',
    `No organization matches missing-${suffix}.`,
  );
  expectAdminError(
    await runAuthAdmin(['reset-link', '--email', unknownEmail], adminEnv()),
    'USER_NOT_FOUND',
    `No user matches ${unknownEmail}.`,
  );
  expectAdminError(
    await runAuthAdmin(['unlock', '--email', unknownEmail], adminEnv()),
    'USER_NOT_FOUND',
    `No user matches ${unknownEmail}.`,
  );
  expectAdminError(
    await runAuthAdmin(
      ['invite', '--org', 'anything', '--email', unknownEmail, '--role', 'owner'],
      adminEnv(),
    ),
    'INVALID_ARGUMENT',
    'The role must be member or admin.',
  );

  const cli = (command: string[]) =>
    execFileSync(process.execPath, ['--import', 'tsx', 'src/auth/built-in/admin.ts', ...command], {
      cwd: resolve('apps/api'),
      env: { ...process.env, ...adminEnv() },
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 60_000,
    });

  let failure: z.infer<typeof execFileFailureSchema> = {};
  try {
    cli(['unlock', '--email', unknownEmail]);
  } catch (error) {
    failure = execFileFailureSchema.parse(error);
  }
  expect(failure.status).toBe(1);
  const lines = (failure.stderr ?? '').trim().split('\n');
  expect(lines).toHaveLength(1);
  expect(adminErrorSchema.parse(JSON.parse(lines[0] ?? ''))).toStrictEqual({
    code: 'USER_NOT_FOUND',
    message: `No user matches ${unknownEmail}.`,
  });

  const known = await signUp('cli-one-line');
  const stdout = cli(['unlock', '--email', known.user.email]);
  const outputLines = stdout.trim().split('\n');
  expect(outputLines).toHaveLength(1);
  expect(adminUnlockOutputSchema.parse(JSON.parse(outputLines[0] ?? ''))).toStrictEqual({
    command: 'unlock',
    email: known.user.email,
    unlocked: true,
  });
});
