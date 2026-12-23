import { Button, InputGroup, InputGroupInput, PanelCard } from '@malmhq/design-system';
import type { SubmitEvent } from 'react';
import { useCallback, useState } from 'react';
import { z } from 'zod';

import { AuthPage } from '#/components/auth/auth-page';
import { formText } from '#/lib/format';

const MIN_PASSWORD_LENGTH = 8;

const errorBodySchema = z.object({ code: z.string() });

const failureMessage = (status: number, code: string | undefined) => {
  if (code === 'ACCOUNT_ALREADY_EXISTS') {
    return 'An account already exists for this email. Sign in instead.';
  }
  if (code === 'INVITATION_NOT_FOUND' || code === 'ORGANIZATION_NOT_FOUND') {
    return 'This invitation has expired or was cancelled. Ask your organization admin for a new invitation.';
  }
  return status === 429
    ? 'Too many attempts. Wait a few minutes, then try again.'
    : 'Something went wrong. Try again.';
};

/** The account is created for the email the invitation names, which the server reads, never this form. */
const register = async (
  apiAddress: string,
  body: { invitationId: string; name: string; password: string },
) => {
  const response = await fetch(`${apiAddress}/api/auth/invitation/register`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.ok) {
    return null;
  }
  const result = errorBodySchema.safeParse(await response.json().catch(() => null));
  const code = result.success ? result.data.code : undefined;
  return failureMessage(response.status, code);
};

const AccountFields = () => (
  <>
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium" htmlFor="name">
        Name
      </label>
      <InputGroup>
        <InputGroupInput autoComplete="name" id="name" maxLength={120} name="name" required />
      </InputGroup>
    </div>
    <div className="flex flex-col gap-2">
      <label className="text-sm font-medium" htmlFor="password">
        Password
      </label>
      <InputGroup>
        <InputGroupInput
          autoComplete="new-password"
          id="password"
          minLength={MIN_PASSWORD_LENGTH}
          name="password"
          required
          type="password"
        />
      </InputGroup>
    </div>
  </>
);

const useCreateAccount = (apiAddress: string, invitationId: string) => {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const send = useCallback(
    async (form: FormData) => {
      setPending(true);
      const message = await register(apiAddress, {
        invitationId,
        name: formText(form, 'name').trim(),
        password: formText(form, 'password'),
      });
      if (message === null) {
        window.location.assign('/evaluations');
        return;
      }
      setError(message);
      setPending(false);
    },
    [apiAddress, invitationId],
  );

  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      void send(new FormData(event.currentTarget));
    },
    [send],
  );

  return { error, pending, submit };
};

/** For a server with no mail: an invited new person makes a password account, which also accepts the invitation. */
export const CreateAccount = ({
  apiAddress,
  invitationId,
}: {
  apiAddress: string;
  invitationId: string;
}) => {
  const { error, pending, submit } = useCreateAccount(apiAddress, invitationId);

  return (
    <AuthPage>
      <PanelCard
        title="Create your account"
        description="You were invited to join an organization. Your account uses the email address the invitation was sent to."
      >
        <form className="flex flex-col gap-6" onSubmit={submit}>
          <AccountFields />
          {error === undefined ? null : (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          )}
          <Button disabled={pending} size="lg" type="submit">
            Create account
          </Button>
          <Button asChild variant="link">
            <a
              href={`/sign-in?redirect=${encodeURIComponent(`/accept-invitation?id=${invitationId}`)}`}
            >
              I already have an account
            </a>
          </Button>
        </form>
      </PanelCard>
    </AuthPage>
  );
};
