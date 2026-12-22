import { expect, test } from 'vitest';
import { pageInvitationInviterSchema } from './built-in-auth.schema.ts';
import { dbUrl } from '../support/disposable-postgres.fixture.ts';
import {
  useBuiltInAuthServer,
  suffix,
  resetRateLimits,
  signUpAs,
  createOrganizationFor,
  pageRequest,
  signInForPage,
  inviteWithOperator,
} from './built-in-auth.fixture.ts';

useBuiltInAuthServer();

test.skipIf(!dbUrl)('the invitation the join page loads names its inviter', async () => {
  await resetRateLimits();
  const owner = await signUpAs(`join-name-owner-${suffix}@example.test`, 'join-name-owner');
  const organization = await createOrganizationFor(
    owner.user.id,
    `Join Name ${suffix}`,
    `join-name-${suffix}`,
  );
  const invitedEmail = `join-name-invited-${suffix}@example.test`;
  const invitation = await inviteWithOperator(organization.id, invitedEmail);
  await signUpAs(invitedEmail, 'join-name-invited');
  const invitedCookie = await signInForPage(invitedEmail);

  const fetched = await pageRequest(
    `/api/auth/organization/get-invitation?id=${encodeURIComponent(invitation.invitation.id)}`,
    { cookie: invitedCookie },
  );
  expect({
    status: fetched.status,
    inviterName: pageInvitationInviterSchema.parse(fetched.body).inviterName,
  }).toStrictEqual({ status: 200, inviterName: 'User join-name-owner' });
});
