import { invitationRowSchema, memberRowSchema, type AdminCommand } from './admin.schema.ts';
import {
  AdminError,
  findMembership,
  findOrganization,
  invitationLifetimeSeconds,
  invitationLink,
  link,
  mailStatus,
  resetTokenLifetimeSeconds,
  rolesIn,
  type AuthContext,
  type CommandContext,
} from './admin-shared.ts';
import {
  localSignInLifetimeSeconds,
  localSignInPrefix,
  newLocalSignInToken,
} from './local-sign-in.ts';

const findInviter = async (context: AuthContext, organizationId: string) => {
  const rows = await context.adapter.findMany({
    model: 'member',
    where: [{ field: 'organizationId', value: organizationId }],
    limit: 100,
  });
  const members = rows.map((row) => memberRowSchema.parse(row));
  return (
    members.find((current) => rolesIn(current.role).includes('owner')) ??
    members.find((current) => rolesIn(current.role).includes('admin'))
  );
};

/** Emails the link when mail is configured, in the name of the person the invitation is attributed to. */
const emailInvitation = async (
  mail: CommandContext['mail'],
  context: AuthContext,
  details: { to: string; organization: string; inviterId: string; link: string },
) => {
  if (!mail) {
    return undefined;
  }
  const sender = await context.internalAdapter.findUserById(details.inviterId);
  return mail.invitation({ ...details, inviter: sender?.name ?? details.organization });
};

export const invite = async (
  { instance, appUrl, mail }: CommandContext,
  { org: reference, email: typed, role }: Extract<AdminCommand, { command: 'invite' }>,
) => {
  // Better Auth lowercases the email, so a re-invite from the members page finds this one.
  const email = typed.toLowerCase();
  const context = await instance.auth.$context;
  const organization = await findOrganization(context, reference);
  if (!organization) {
    throw new AdminError('ORGANIZATION_NOT_FOUND', `No organization matches ${reference}.`);
  }
  const invitee = await context.internalAdapter.findUserByEmail(email);
  if (invitee && (await findMembership(context, organization.id, invitee.user.id))) {
    throw new AdminError('ALREADY_MEMBER', `${email} already belongs to ${organization.name}.`);
  }
  const inviter = await findInviter(context, organization.id);
  if (!inviter) {
    throw new AdminError(
      'INVITER_NOT_FOUND',
      `${organization.name} has no owner or admin to attribute the invitation to.`,
    );
  }

  const id = context.generateId({ model: 'invitation' });
  if (!id) {
    throw new AdminError('INVITATION_ID_UNAVAILABLE', 'Better Auth did not generate an id.');
  }
  const invitation = invitationRowSchema.parse(
    await context.adapter.create({
      model: 'invitation',
      data: {
        id,
        organizationId: organization.id,
        email,
        role,
        status: 'pending',
        expiresAt: new Date(Date.now() + invitationLifetimeSeconds * 1000),
        createdAt: new Date(),
        inviterId: inviter.userId,
      },
      forceAllowId: true,
    }),
  );

  // A re-invite replaces the pending invitation, so an id that leaked stops working.
  await instance.cancelSupersededInvitations(organization.id, email);

  const acceptUrl = invitationLink(appUrl, invitation.id);
  const sent = await emailInvitation(mail, context, {
    to: email,
    organization: organization.name,
    inviterId: inviter.userId,
    link: acceptUrl,
  });

  return {
    command: 'invite',
    organization: { id: organization.id, name: organization.name, slug: organization.slug },
    invitation: {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
    },
    acceptUrl,
    mail: mailStatus(sent),
  };
};

export const resetLink = async (
  { instance, appUrl, mail, takeResetToken }: CommandContext,
  { email }: Extract<AdminCommand, { command: 'reset-link' }>,
) => {
  const context = await instance.auth.$context;
  if (!(await context.internalAdapter.findUserByEmail(email))) {
    throw new AdminError('USER_NOT_FOUND', `No user matches ${email}.`);
  }
  await instance.auth.api.requestPasswordReset({ body: { email } });
  const token = takeResetToken();
  if (!token) {
    throw new AdminError('RESET_TOKEN_UNAVAILABLE', 'Better Auth did not issue a reset token.');
  }
  const resetUrl = link(appUrl, '/reset-password', token);
  return {
    command: 'reset-link',
    email,
    resetUrl,
    expiresInSeconds: resetTokenLifetimeSeconds,
    mail: mailStatus(await mail?.reset({ to: email, link: resetUrl })),
  };
};

export const unlock = async (
  { instance }: CommandContext,
  { email }: Extract<AdminCommand, { command: 'unlock' }>,
) => {
  const context = await instance.auth.$context;
  if (!(await context.internalAdapter.findUserByEmail(email))) {
    throw new AdminError('USER_NOT_FOUND', `No user matches ${email}.`);
  }
  await instance.unlockAccount(email);
  return { command: 'unlock', email, unlocked: true };
};

/** The token `malm` hands to the person's browser to sign the local owner in once. */
export const signInToken = async (
  { instance }: CommandContext,
  { org }: Extract<AdminCommand, { command: 'sign-in-token' }>,
) => {
  // The endpoint that would take the token decides.
  if (!instance.auth.options.plugins.some(({ id }) => id === 'malm-local-sign-in')) {
    throw new AdminError(
      'LOCAL_SERVER_ONLY',
      'A one-time sign-in exists only on a server no other machine can reach.',
    );
  }
  const context = await instance.auth.$context;
  const owner = await findInviter(context, org);
  if (!owner || !rolesIn(owner.role).includes('owner')) {
    throw new AdminError('USER_NOT_FOUND', 'The organization has no owner.');
  }
  const token = newLocalSignInToken();
  await context.internalAdapter.createVerificationValue({
    identifier: `${localSignInPrefix}${token}`,
    value: owner.userId,
    expiresAt: new Date(Date.now() + localSignInLifetimeSeconds * 1000),
  });
  return { command: 'sign-in-token', token, expiresInSeconds: localSignInLifetimeSeconds };
};
