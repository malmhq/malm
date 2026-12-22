import { Button } from '@malmhq/design-system';
import type { SubmitEvent } from 'react';
import { useCallback, useState } from 'react';

import type { SignInOptions } from '#/features/sign-in/sign-in-options';
import { AuthCard } from '#/components/auth/auth-page';
import { GithubIcon, GoogleIcon } from '#/components/auth/brand-icons';
import { FormInput } from '#/components/ui/form-input';
import { formText } from '#/lib/format';

interface EmailStepProps {
  options: SignInOptions;
  heading?: { title: string; description: string } | undefined;
  onEmail: (email: string, password: string) => Promise<string | undefined>;
  onProvider: (provider: 'google' | 'github') => Promise<string | undefined>;
}

const providers = {
  google: { label: 'Google', Icon: GoogleIcon },
  github: { label: 'GitHub', Icon: GithubIcon },
} as const;

const ProviderButton = ({
  provider,
  onProvider,
}: {
  provider: 'google' | 'github';
  onProvider: (provider: 'google' | 'github') => Promise<void>;
}) => {
  const choose = useCallback(() => {
    void onProvider(provider);
  }, [provider, onProvider]);
  const { label, Icon } = providers[provider];
  return (
    <Button onClick={choose} size="lg" type="button" variant="outline">
      <Icon />
      {label}
    </Button>
  );
};

const EmailField = () => (
  <div className="flex flex-col gap-2">
    <label className="text-sm font-medium" htmlFor="email">
      Email
    </label>
    <FormInput
      autoComplete="username"
      id="email"
      name="email"
      placeholder="you@company.com"
      required
      type="email"
    />
  </div>
);

const PasswordField = () => (
  <div className="flex flex-col gap-2">
    <label className="text-sm font-medium" htmlFor="password">
      Password
    </label>
    <FormInput
      autoComplete="current-password"
      id="password"
      name="password"
      required
      type="password"
    />
  </div>
);

const ProviderRow = ({
  providers: names,
  onProvider,
}: {
  providers: SignInOptions['providers'];
  onProvider: (provider: 'google' | 'github') => Promise<void>;
}) =>
  names.length === 0 ? null : (
    <>
      <div className="flex items-center gap-3">
        <div className="h-px flex-1 bg-border/50" />
        <p className="text-xs text-muted-foreground">or continue with</p>
        <div className="h-px flex-1 bg-border/50" />
      </div>
      <div className="grid grid-cols-2 gap-2">
        {names.map((provider) => (
          <ProviderButton key={provider} onProvider={onProvider} provider={provider} />
        ))}
      </div>
    </>
  );

const Terms = () => (
  <p className="text-xs text-muted-foreground">
    By continuing you agree to the <a href="https://malmhq.com/terms">Terms</a> and{' '}
    <a href="https://malmhq.com/privacy">Privacy Policy</a>.
  </p>
);

export const EmailStep = ({ options, heading, onEmail, onProvider }: EmailStepProps) => {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const chooseProvider = useCallback(
    async (provider: 'google' | 'github') => {
      setError(await onProvider(provider));
    },
    [onProvider],
  );

  const send = useCallback(
    async (form: FormData) => {
      setPending(true);
      setError(await onEmail(formText(form, 'email'), formText(form, 'password')));
      setPending(false);
    },
    [onEmail],
  );

  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      void send(new FormData(event.currentTarget));
    },
    [send],
  );

  return (
    <AuthCard
      title={heading?.title ?? (options.emailCode ? 'Log in or sign up to Malm' : 'Log in to Malm')}
      description={heading?.description ?? "See your product from an agent's perspective."}
    >
      <form className="flex flex-col gap-6" onSubmit={submit}>
        <EmailField />
        {options.emailCode ? null : <PasswordField />}
        {error === undefined ? null : (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
        <Button disabled={pending} size="lg" type="submit">
          {options.emailCode ? 'Continue with email' : 'Log in'}
        </Button>
      </form>
      <ProviderRow onProvider={chooseProvider} providers={options.providers} />
      <Terms />
    </AuthCard>
  );
};
