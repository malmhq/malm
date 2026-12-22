import { useRouter } from '@tanstack/react-router';
import { useCallback } from 'react';

export const CODE_EXPIRED = 'That code expired.';

const problemText: Record<string, string> = {
  INVALID_OTP: 'That code is not right. Try again.',
  OTP_EXPIRED: CODE_EXPIRED,
  TOO_MANY_ATTEMPTS: 'Too many wrong tries. Send a new code.',
};

/** Sending an email code and signing in with it. `done` runs after a successful sign-in. */
export const useCodeSignIn = (codeEmail: string | undefined, done: () => void) => {
  const { authClient } = useRouter().options.context;

  const sendCode = useCallback(
    async (email: string) => {
      const { error } = await authClient.emailOtp.sendVerificationOtp({
        email,
        type: 'sign-in',
      });
      return error?.message;
    },
    [authClient.emailOtp],
  );

  const submitCode = useCallback(
    async (code: string) => {
      const { error } = await authClient.signIn.emailOtp({
        email: codeEmail ?? '',
        otp: code,
      });
      if (error === null) {
        done();
      }
      return error === null ? undefined : (problemText[error.code ?? ''] ?? error.message);
    },
    [done, codeEmail, authClient.signIn],
  );

  const resend = useCallback(async () => await sendCode(codeEmail ?? ''), [sendCode, codeEmail]);

  return { sendCode, submitCode, resend };
};
