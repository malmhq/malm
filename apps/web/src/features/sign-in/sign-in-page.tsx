import { useRouter } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import { AuthPage } from '#/components/auth/auth-page';
import { AgentPromptCard, AgentSignUpButton } from '#/features/sign-in/agent-prompt-card';
import { CodeStep } from '#/features/sign-in/code-step';
import { EmailStep } from '#/features/sign-in/email-step';
import { forgetSessionContext } from '#/lib/active-organization';
import { followTarget, redirectTarget } from '#/features/sign-in/redirect-target';
import { useCodeSignIn } from '#/features/sign-in/use-code-sign-in';
import { useSignInActions } from '#/features/sign-in/use-sign-in-actions';
import type { SignInOptions } from '#/features/sign-in/sign-in-options';

interface SignInPageProps {
  options: SignInOptions;
  redirect: string | undefined;
  /** A page that sends people through sign in (an invitation) replaces the title and drops the agent prompt. */
  heading?: { title: string; description: string } | undefined;
  agentOpen?: boolean;
  onAgent?: (open: boolean) => void;
}

const SignInSteps = ({
  options,
  redirect,
  heading,
  onAgent,
}: Omit<SignInPageProps, 'agentOpen' | 'onAgent'> & { onAgent: () => void }) => {
  const router = useRouter();
  const { apiAddress } = router.options.context;
  const [codeEmail, setCodeEmail] = useState<string>();
  const target = redirectTarget(redirect, apiAddress);

  const done = useCallback(() => {
    forgetSessionContext(router.options.context.queryClient);
    followTarget(target, router.history.push);
  }, [target, router.history.push, router.options.context.queryClient]);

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

  return codeEmail === undefined ? (
    <>
      <EmailStep
        heading={heading}
        onEmail={submitEmail}
        onProvider={chooseProvider}
        options={options}
      />
      {heading === undefined ? <AgentSignUpButton onClick={onAgent} /> : null}
    </>
  ) : (
    <CodeStep
      email={codeEmail}
      onCode={submitCode}
      onDifferentEmail={differentEmail}
      onResend={resend}
    />
  );
};

/** Sign up and log in in one flow; "Let your agent sign up" swaps the card for the agent prompt. */
export const SignInPage = ({ agentOpen = false, onAgent, ...props }: SignInPageProps) => {
  const openAgent = useCallback(() => {
    onAgent?.(true);
  }, [onAgent]);
  const closeAgent = useCallback(() => {
    onAgent?.(false);
  }, [onAgent]);

  return (
    <AuthPage>
      {agentOpen ? (
        <AgentPromptCard onSkip={closeAgent} />
      ) : (
        <SignInSteps {...props} onAgent={openAgent} />
      )}
    </AuthPage>
  );
};
