import { Button } from '@malmhq/design-system';
import { Link } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { AuthCard, AuthPage } from '#/components/auth/auth-page';
import { SignedInAs } from '#/components/auth/signed-in-as';
import type { createAuthClient } from '#/lib/auth-client';
import { CreateAccount } from '#/features/accept-invitation/create-account';
import { SignInPage } from '#/features/sign-in/sign-in-page';
import type { SignInOptions } from '#/features/sign-in/sign-in-options';
import type { InvitationState } from '#/features/accept-invitation/load-invitation';

type AuthClient = ReturnType<typeof createAuthClient>;

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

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

const useSignOut = (authClient: AuthClient) => {
  const [signingOut, setSigningOut] = useState(false);
  const signOut = useCallback(() => {
    setSigningOut(true);
    void authClient.signOut().then(() => {
      window.location.reload();
      return null;
    });
  }, [authClient]);
  return { signOut, signingOut };
};

const WrongAccountSignOut = ({ authClient }: { authClient: AuthClient }) => {
  const { signOut, signingOut } = useSignOut(authClient);
  return (
    <Button size="sm" disabled={signingOut} onClick={signOut}>
      Sign out
    </Button>
  );
};

interface InvitationProps {
  authClient: AuthClient;
  state: Extract<InvitationState, { kind: 'invitation' }>;
}

const useRespond = ({ authClient, state }: InvitationProps) => {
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
  const accept = useCallback(() => {
    void respond(true);
  }, [respond]);
  const decline = useCallback(() => {
    void respond(false);
  }, [respond]);

  return { pending, failure, declined, accept, decline };
};

const Invitation = ({ authClient, state }: InvitationProps) => {
  const { pending, failure, declined, accept, decline } = useRespond({ authClient, state });
  const { signOut, signingOut } = useSignOut(authClient);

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
      description={`${state.inviterName || state.inviterEmail} invited you as a ${capitalize(state.role)}.`}
    >
      <SignedInAs
        email={state.userEmail}
        name={state.userName}
        onSwitch={signOut}
        switching={signingOut}
      />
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

const signedOutHeading = {
  title: 'Sign in to join',
  description:
    'You were invited to join an organization. Sign in with the email address the invitation was sent to.',
};

const SignedOut = ({
  apiAddress,
  options,
  invitationId,
}: {
  apiAddress: string;
  options: SignInOptions;
  invitationId: string;
}) =>
  options.emailCode ? (
    <SignInPage
      heading={signedOutHeading}
      options={options}
      redirect={`/accept-invitation?id=${invitationId}`}
    />
  ) : (
    <CreateAccount apiAddress={apiAddress} invitationId={invitationId} />
  );

type Notice = Exclude<InvitationState, { kind: 'invitation' | 'signed-out' }>;

const InvitationNotice = ({ authClient, state }: { authClient: AuthClient; state: Notice }) => {
  if (state.kind === 'invalid') {
    return (
      <Shell title="Invitation not found">
        <p>
          This invitation has expired or was cancelled. Ask your organization admin for a new
          invitation.
        </p>
      </Shell>
    );
  }
  if (state.kind === 'error') {
    return (
      <Shell title="Something went wrong">
        <p>{state.message}</p>
      </Shell>
    );
  }
  if (state.kind === 'already-member') {
    return (
      <Shell title="You are already a member">
        <p>You already belong to {state.organizationName}.</p>
        <Button asChild>
          <Link to="/evaluations">Go to evaluations</Link>
        </Button>
      </Shell>
    );
  }
  return (
    <Shell title="Wrong account">
      <p>
        This invitation belongs to another account. You are signed in as {state.email}. Sign out and
        sign in with the invited email address.
      </p>
      <WrongAccountSignOut authClient={authClient} />
    </Shell>
  );
};

export const AcceptInvitation = ({
  authClient,
  apiAddress,
  options,
  state,
}: {
  authClient: AuthClient;
  apiAddress: string;
  /** Without mail there is no emailed sign-in code, so an invited new person sets a password. */
  options: SignInOptions;
  state: InvitationState;
}) => {
  if (state.kind === 'signed-out') {
    return (
      <SignedOut apiAddress={apiAddress} options={options} invitationId={state.invitationId} />
    );
  }
  if (state.kind === 'invitation') {
    return <Invitation authClient={authClient} state={state} />;
  }
  return <InvitationNotice authClient={authClient} state={state} />;
};
