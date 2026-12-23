import { Button, Input, PanelCard } from '@malmhq/design-system';
import { XCircleIcon } from '@phosphor-icons/react';
import { useRouter } from '@tanstack/react-router';
import type { SubmitEvent } from 'react';
import { useCallback, useState } from 'react';

import { AuthPage } from '#/components/auth/auth-page';
import { formText } from '#/lib/format';

const MIN_PASSWORD_LENGTH = 8;

const PasswordInput = ({ name, label }: { name: string; label: string }) => (
  <div className="flex flex-col gap-2">
    <label className="text-sm font-medium" htmlFor={name}>
      {label}
    </label>
    <Input
      autoComplete="new-password"
      id={name}
      minLength={MIN_PASSWORD_LENGTH}
      name={name}
      required
      type="password"
      variant="form"
    />
  </div>
);

/** The raw query string: the router's search parser would turn a numeric token into a number. */
const tokenInAddress = () => new URLSearchParams(window.location.search).get('token') ?? '';

/** The token stays in memory only: it leaves the address bar and history when the form appears. */
const useHideToken = () => {
  const { history } = useRouter();
  return useCallback(
    (form: HTMLFormElement | null) => {
      if (form !== null) {
        history.replace('/reset-password');
      }
    },
    [history],
  );
};

const useResetPassword = () => {
  const router = useRouter();
  const { authClient } = router.options.context;
  // Empty without a usable link: none in the address, or the server refused it.
  const [token, setToken] = useState(tokenInAddress);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const send = useCallback(
    async (form: FormData) => {
      const newPassword = formText(form, 'password');
      if (newPassword !== formText(form, 'confirmation')) {
        setError('The passwords do not match.');
        return;
      }
      setError(undefined);
      setPending(true);
      const result = await authClient
        .resetPassword({ newPassword, token })
        .catch(() => ({ error: { code: undefined, message: undefined } }));
      if (result.error === null) {
        router.history.push('/sign-in');
        return;
      }
      setPending(false);
      if (result.error.code === 'INVALID_TOKEN') {
        setToken('');
        return;
      }
      setError(result.error.message ?? 'Something went wrong. Try again.');
    },
    [authClient, router.history, token],
  );

  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      void send(new FormData(event.currentTarget));
    },
    [send],
  );

  return { invalid: token === '', error, pending, submit };
};

/** Sets the password from a set-password or reset link. The token is the proof: no session needed. */
export const ResetPassword = () => {
  const { invalid, error, pending, submit } = useResetPassword();
  const hideToken = useHideToken();

  return (
    <AuthPage>
      {invalid ? (
        <PanelCard
          description="Ask your organization admin for a new password link."
          icon={<XCircleIcon aria-hidden className="text-destructive" size={20} />}
          roomy
          title="Link not valid"
        />
      ) : (
        <PanelCard title="Set a new password">
          <form className="flex flex-col gap-6" onSubmit={submit} ref={hideToken}>
            <PasswordInput label="New password" name="password" />
            <PasswordInput label="Confirm new password" name="confirmation" />
            {error === undefined ? null : (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            )}
            <Button disabled={pending} size="lg" type="submit">
              Set password
            </Button>
          </form>
        </PanelCard>
      )}
    </AuthPage>
  );
};
