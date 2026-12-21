import { useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';

const problemText: Record<string, string> = {
  INVALID_OTP: 'That code is not right. Check the email and try again.',
  OTP_EXPIRED: 'This code has expired. Send a new code.',
  TOO_MANY_ATTEMPTS: 'Too many wrong tries. Send a new code.',
};

/** Sending an email code and signing in with it. `done` runs after a successful sign-in. */
export const useCodeSignIn = (codeEmail: string | undefined, done: () => void) => {
  const { authClient } = useRouter().options.context;

  const sendCode = useCallback(
    async (email: string) => {
      const { error } = await authClient.emailOtp.sendVerificationOtp({ email, type: 'sign-in' });
      return error?.message;
    },
    [authClient.emailOtp.sendVerificationOtp],
  );

  const submitCode = useCallback(
    async (code: string) => {
      const { error } = await authClient.signIn.emailOtp({ email: codeEmail ?? '', otp: code });
      if (error === null) {
        done();
        return;
      }
      return problemText[error.code ?? ''] ?? error.message;
    },
    [done, codeEmail, authClient.signIn.emailOtp],
  );

  const resend = useCallback(() => sendCode(codeEmail ?? ''), [sendCode, codeEmail]);

  return { sendCode, submitCode, resend };
};
