import { Button, Card, CardContent, CardHeader, MalmLogo } from '@malmhq/design-system';
import { useCallback, useState } from 'react';

import type { createAuthClient } from '#/lib/auth-client';
import type { InvitationState } from '#/features/accept-invitation/load-invitation';

type AuthClient = ReturnType<typeof createAuthClient>;

const Shell = ({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
}) => (
  <main className="bg-background flex min-h-screen flex-col items-center gap-6 p-8 pt-28">
    <MalmLogo />
    <Card className="w-full max-w-sm">
      <CardHeader>
        <h1 className="text-2xl">{title}</h1>
        {description === undefined ? null : (
          <p className="text-muted-foreground text-sm">{description}</p>
        )}
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-6">{children}</div>
      </CardContent>
    </Card>
  </main>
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
  state,
}: {
  authClient: AuthClient;
  state: InvitationState;
}) => {
  switch (state.kind) {
    case 'signed-out':
      return (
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
