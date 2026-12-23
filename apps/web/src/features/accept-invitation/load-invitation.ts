import { readSession } from '#/lib/auth-client';
import { z } from 'zod';

import type { createAuthClient } from '#/lib/auth-client';

type AuthClient = ReturnType<typeof createAuthClient>;

export type InvitationState =
  | { kind: 'signed-out'; invitationId: string }
  | { kind: 'invalid' }
  | { kind: 'error'; message: string }
  | { kind: 'wrong-account'; email: string }
  | { kind: 'already-member'; organizationName: string }
  | {
      kind: 'invitation';
      invitationId: string;
      organizationId: string;
      organizationName: string;
      inviterEmail: string;
      /** The inviter's name; empty when they have none, so the page falls back to the email. */
      inviterName: string;
      role: string;
      userEmail: string;
      userName: string;
    };

// The API adds the inviter's name to Better Auth's invitation; the client type does not know it.
const inviterNameSchema = z.object({ inviterName: z.string().nullable() });

const invitationIdPattern = /^[A-Za-z0-9_-]{8,128}$/u;
const wrongRecipientCodes = new Set([
  'YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION',
  'EMAIL_VERIFICATION_REQUIRED_FOR_INVITATION',
  'EMAIL_VERIFICATION_REQUIRED_BEFORE_ACCEPTING_OR_REJECTING_INVITATION',
]);

/** Mirrors the API's HTML accept page: same Better Auth calls, same error codes. */
export const loadInvitation = async (
  authClient: AuthClient,
  invitationId: string | undefined,
): Promise<InvitationState> => {
  if (invitationId === undefined || !invitationIdPattern.test(invitationId)) {
    return { kind: 'invalid' };
  }
  const session = await readSession(authClient);
  if (session === null) {
    return { kind: 'signed-out', invitationId };
  }
  const { data: invitation, error } = await authClient.organization.getInvitation({
    query: { id: invitationId },
  });
  if (invitation === null) {
    if (error.code !== undefined && wrongRecipientCodes.has(error.code)) {
      return { kind: 'wrong-account', email: session.user.email };
    }
    if (error.code === 'INVITATION_NOT_FOUND') {
      return { kind: 'invalid' };
    }
    return { kind: 'error', message: error.message ?? 'Something went wrong. Reload the page.' };
  }
  const { data: organizations } = await authClient.organization.list();
  if (
    organizations?.some((organization) => organization.id === invitation.organizationId) === true
  ) {
    return {
      kind: 'already-member',
      organizationName: invitation.organizationName,
    };
  }
  return {
    kind: 'invitation',
    invitationId,
    organizationId: invitation.organizationId,
    organizationName: invitation.organizationName,
    inviterEmail: invitation.inviterEmail,
    inviterName: inviterNameSchema.parse(invitation).inviterName ?? '',
    role: invitation.role,
    userEmail: session.user.email,
    userName: session.user.name,
  };
};
