import { Button, InputGroup, InputGroupInput } from '@malmhq/design-system';
import { GithubLogoIcon, GoogleLogoIcon } from '@phosphor-icons/react';
import type { SubmitEvent } from 'react';
import { useCallback, useState } from 'react';

import type { SignInOptions } from '#/features/sign-in/sign-in-options';
import { AuthCard } from '#/components/auth/auth-page';

interface EmailStepProps {
  options: SignInOptions;
  onEmail: (email: string, password: string) => Promise<string | undefined>;
  onProvider: (provider: 'google' | 'github') => Promise<string | undefined>;
}

const providers = {
  google: { label: 'Google', Icon: GoogleLogoIcon },
  github: { label: 'GitHub', Icon: GithubLogoIcon },
} as const;

const ProviderButton = ({
  provider,
  onProvider,
}: {
  provider: 'google' | 'github';
  onProvider: (provider: 'google' | 'github') => Promise<void>;
}) => {
  const choose = useCallback(() => onProvider(provider), [provider, onProvider]);
  const { label, Icon } = providers[provider];
  return (
    <Button onClick={choose} size="lg" type="button" variant="outline">
      <Icon />
      {label}
    </Button>
  );
};

export const EmailStep = ({ options, onEmail, onProvider }: EmailStepProps) => {
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  const chooseProvider = useCallback(
    async (provider: 'google' | 'github') => {
      setError(await onProvider(provider));
    },
    [onProvider],
  );

  const submit = useCallback(
    async (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      setPending(true);
      setError(await onEmail(String(form.get('email')), String(form.get('password') ?? '')));
      setPending(false);
    },
    [onEmail],
  );

  return (
    <AuthCard
      title={options.emailCode ? 'Log in or sign up to Malm' : 'Log in to Malm'}
      description="See your product from an agent's perspective."
    >
      <form className="flex flex-col gap-6" onSubmit={submit}>
        <div className="flex flex-col gap-2">
          <label className="text-sm font-medium" htmlFor="email">
            Email
          </label>
          <InputGroup>
            <InputGroupInput
              autoComplete="username"
              id="email"
              name="email"
              placeholder="you@company.com"
              required
              type="email"
            />
          </InputGroup>
        </div>
        {options.emailCode ? null : (
          <div className="flex flex-col gap-2">
            <label className="text-sm font-medium" htmlFor="password">
              Password
            </label>
            <InputGroup>
              <InputGroupInput
                autoComplete="current-password"
                id="password"
                name="password"
                required
                type="password"
              />
            </InputGroup>
          </div>
        )}
        {error === undefined ? null : (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        )}
        <Button disabled={pending} size="lg" type="submit">
          {options.emailCode ? 'Continue with email' : 'Log in'}
        </Button>
      </form>
      {options.providers.length === 0 ? null : (
        <>
          <div className="flex items-center gap-3">
            <div className="bg-border h-px flex-1" />
            <p className="text-muted-foreground text-xs">or continue with</p>
            <div className="bg-border h-px flex-1" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            {options.providers.map((provider) => (
              <ProviderButton key={provider} onProvider={chooseProvider} provider={provider} />
            ))}
          </div>
        </>
      )}
    </AuthCard>
  );
};
