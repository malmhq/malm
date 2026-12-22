import { useRouter } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { AuthPage } from '#/components/auth/auth-page';
import { AgentPromptCard } from '#/features/sign-in/agent-prompt-card';
import { CodeStep } from '#/features/sign-in/code-step';
import { EmailStep } from '#/features/sign-in/email-step';
import { followTarget, redirectTarget } from '#/features/sign-in/redirect-target';
import { useCodeSignIn } from '#/features/sign-in/use-code-sign-in';
import { useSignInActions } from '#/features/sign-in/use-sign-in-actions';
import type { SignInOptions } from '#/features/sign-in/sign-in-options';

interface SignInPageProps {
  options: SignInOptions;
  redirect: string | undefined;
  /** A page that sends people through sign in (an invitation) replaces the title and drops the agent prompt. */
  heading?: { title: string; description: string } | undefined;
}

/** Sign up and log in in one flow. The agent prompt card (D2b) goes below the card in this column. */
export const SignInPage = ({ options, redirect, heading }: SignInPageProps) => {
  const router = useRouter();
  const { apiAddress } = router.options.context;
  const [codeEmail, setCodeEmail] = useState<string>();
  const target = redirectTarget(redirect, apiAddress);

  const done = useCallback(() => {
    followTarget(target, router.history.push);
  }, [target, router.history.push]);

  const { sendCode, submitCode, resend } = useCodeSignIn(codeEmail, done);

  const { submitEmail, chooseProvider } = useSignInActions({
    options,
    target,
    done,
    sendCode,
    onCodeSent: setCodeEmail,
  });

  const differentEmail = useCallback(() => {
    setCodeEmail(undefined);
  }, []);

  return (
    <AuthPage>
      {codeEmail === undefined ? (
        <EmailStep
          heading={heading}
          onEmail={submitEmail}
          onProvider={chooseProvider}
          options={options}
        />
      ) : (
        <CodeStep
          email={codeEmail}
          onCode={submitCode}
          onDifferentEmail={differentEmail}
          onResend={resend}
        />
      )}
      {heading === undefined ? <AgentPromptCard /> : null}
    </AuthPage>
  );
};
