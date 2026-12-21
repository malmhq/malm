import { Button } from '@malmhq/design-system';
import { useCallback, useState } from 'react';

import { AuthCard, AuthPage } from '#/components/auth-page';
import type { createAuthClient } from '#/lib/auth-client';
import { CreateAccount } from '#/features/accept-invitation/create-account';
import type { InvitationState } from '#/features/accept-invitation/load-invitation';

type AuthClient = ReturnType<typeof createAuthClient>;

const Shell = ({
  title,
  description,
  children,
}: {
  title: string;
  description?: string | undefined;
  children: React.ReactNode;
}) => (
  <AuthPage>
    <AuthCard title={title} description={description}>
      {children}
    </AuthCard>
  </AuthPage>
);

const SignOutButton = ({
  authClient,
  variant,
  children,
}: {
  authClient: AuthClient;
  variant: 'default' | 'link';
  children: string;
}) => {
  const [signingOut, setSigningOut] = useState(false);
  const signOut = useCallback(async () => {
    setSigningOut(true);
    await authClient.signOut();
    window.location.reload();
  }, [authClient]);
  return (
    <Button variant={variant} size="sm" disabled={signingOut} onClick={signOut}>
      {children}
    </Button>
  );
};

const Invitation = ({
  authClient,
  state,
}: {
  authClient: AuthClient;
  state: Extract<InvitationState, { kind: 'invitation' }>;
}) => {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [declined, setDeclined] = useState(false);

  const respond = useCallback(
    async (approve: boolean) => {
      setPending(true);
      setFailure(undefined);
      const { invitationId } = state;
      const { error } = approve
        ? await authClient.organization.acceptInvitation({ invitationId })
        : await authClient.organization.rejectInvitation({ invitationId });
      if (error !== null) {
        setPending(false);
        setFailure(error.message ?? 'Something went wrong. Try again.');
        return;
      }
      if (!approve) {
        setDeclined(true);
        return;
      }
      const active = await authClient.organization.setActive({
        organizationId: state.organizationId,
      });
      if (active.error !== null) {
        setPending(false);
        setFailure(active.error.message ?? 'Something went wrong. Try again.');
        return;
      }
      window.location.assign('/evaluations');
    },
    [authClient, state],
  );
  const accept = useCallback(() => respond(true), [respond]);
  const decline = useCallback(() => respond(false), [respond]);

  if (declined) {
    return (
      <Shell title="Invitation declined">
        <p>You declined the invitation to {state.organizationName}. You can close this page.</p>
      </Shell>
    );
  }
  return (
    <Shell
      title={`Join ${state.organizationName}`}
      description={`${state.inviterEmail} invited you as a ${state.role}.`}
    >
      <div className="bg-muted flex items-center justify-between gap-3 rounded-md p-3">
        <div className="flex flex-col">
          <span className="text-muted-foreground text-xs">Signed in as</span>
          <span className="text-sm font-medium">{state.userEmail}</span>
        </div>
        <SignOutButton authClient={authClient} variant="link">
          Switch
        </SignOutButton>
      </div>
      {failure === undefined ? null : <p role="alert">{failure}</p>}
      <div className="flex flex-col gap-2">
        <Button size="lg" disabled={pending} onClick={accept}>
          Accept invite
        </Button>
        <Button variant="ghost" size="lg" disabled={pending} onClick={decline}>
          Decline invite
        </Button>
      </div>
    </Shell>
  );
};

export const AcceptInvitation = ({
  authClient,
  apiAddress,
  emailCode,
  state,
}: {
  authClient: AuthClient;
  apiAddress: string;
  /** Without mail there is no emailed sign-in code, so an invited new person sets a password. */
  emailCode: boolean;
  state: InvitationState;
}) => {
  switch (state.kind) {
    case 'signed-out':
      return emailCode ? (
        <Shell title="You were invited to join an organization">
          <p>Sign in with the email address the invitation was sent to to join.</p>
          <Button asChild>
            <a
              href={`/sign-in?redirect=${encodeURIComponent(`/accept-invitation?id=${state.invitationId}`)}`}
            >
              Sign in
            </a>
          </Button>
        </Shell>
      ) : (
        <CreateAccount apiAddress={apiAddress} invitationId={state.invitationId} />
      );
    case 'invalid':
      return (
        <Shell title="Invitation not found">
          <p>
            This invitation has expired or was cancelled. Ask your organization admin for a new
            invitation.
          </p>
        </Shell>
      );
    case 'error':
      return (
        <Shell title="Something went wrong">
          <p>{state.message}</p>
        </Shell>
      );
    case 'already-member':
      return (
        <Shell title="You are already a member">
          <p>You already belong to {state.organizationName}.</p>
          <Button asChild>
            <a href="/evaluations">Go to evaluations</a>
          </Button>
        </Shell>
      );
    case 'wrong-account':
      return (
        <Shell title="Wrong account">
          <p>
            This invitation belongs to another account. You are signed in as {state.email}. Sign out
            and sign in with the invited email address.
          </p>
          <SignOutButton authClient={authClient} variant="default">
            Sign out
          </SignOutButton>
        </Shell>
      );
    default:
      return <Invitation authClient={authClient} state={state} />;
  }
};
