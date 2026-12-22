import { useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';

import type { SignInOptions } from '#/features/sign-in/sign-in-options';

interface SignInActionsInput {
  options: SignInOptions;
  target: string;
  done: () => void;
  sendCode: (email: string) => Promise<string | undefined>;
  onCodeSent: (email: string) => void;
}

/** The email-step actions: email with a code or a password, or a social provider. */
export const useSignInActions = ({
  options,
  target,
  done,
  sendCode,
  onCodeSent,
}: SignInActionsInput) => {
  const { authClient } = useRouter().options.context;

  const submitEmail = useCallback(
    async (email: string, password: string) => {
      if (options.emailCode) {
        const message = await sendCode(email);
        if (message === undefined) {
          onCodeSent(email);
        }
        return message;
      }
      const { error } = await authClient.signIn.email({ email, password });
      if (error === null) {
        done();
      }
      return error?.message;
    },
    [options.emailCode, authClient.signIn, done, sendCode, onCodeSent],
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
    [target, authClient.signIn],
  );

  return { submitEmail, chooseProvider };
};
