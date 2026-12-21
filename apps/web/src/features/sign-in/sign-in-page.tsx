import { useRouter } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { AuthPage } from '#/components/auth/auth-page';
import { AgentPromptCard } from '#/features/sign-in/agent-prompt-card';
import { CodeStep } from '#/features/sign-in/code-step';
import { EmailStep } from '#/features/sign-in/email-step';
import { followTarget, redirectTarget } from '#/features/sign-in/redirect-target';
import { useCodeSignIn } from '#/features/sign-in/use-code-sign-in';
import type { SignInOptions } from '#/features/sign-in/sign-in-options';

interface SignInPageProps {
  options: SignInOptions;
  redirect: string | undefined;
}

/** Sign up and log in in one flow. The agent prompt card (D2b) goes below the card in this column. */
export const SignInPage = ({ options, redirect }: SignInPageProps) => {
  const router = useRouter();
  const { authClient, apiAddress } = router.options.context;
  const [codeEmail, setCodeEmail] = useState<string>();
  const target = redirectTarget(redirect, apiAddress);

  const done = useCallback(() => {
    followTarget(target, router.history.push);
  }, [target, router.history.push]);

  const { sendCode, submitCode, resend } = useCodeSignIn(codeEmail, done);

  const submitEmail = useCallback(
    async (email: string, password: string) => {
      if (options.emailCode) {
        const message = await sendCode(email);
        if (message === undefined) {
          setCodeEmail(email);
        }
        return message;
      }
      const { error } = await authClient.signIn.email({ email, password });
      if (error === null) {
        done();
      }
      return error?.message;
    },
    [options.emailCode, authClient.signIn.email, done, sendCode],
  );

  const chooseProvider = useCallback(
    async (provider: 'google' | 'github') => {
      const { error } = await authClient.signIn.social({
        provider,
        callbackURL: new URL(target, window.location.origin).href,
        errorCallbackURL: `${window.location.origin}/sign-in`,
      });
      return error?.message;
    },
    [target, authClient.signIn.social],
  );

  const differentEmail = useCallback(() => {
    setCodeEmail(undefined);
  }, []);

  return (
    <AuthPage>
      {codeEmail === undefined ? (
        <EmailStep onEmail={submitEmail} onProvider={chooseProvider} options={options} />
      ) : (
        <CodeStep
          email={codeEmail}
          onCode={submitCode}
          onDifferentEmail={differentEmail}
          onResend={resend}
        />
      )}
      <AgentPromptCard />
    </AuthPage>
  );
};
