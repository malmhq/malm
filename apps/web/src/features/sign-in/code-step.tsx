import { Button, InputGroup, InputGroupInput } from '@malmhq/design-system';
import type { ChangeEvent, SubmitEvent } from 'react';
import { useCallback, useState } from 'react';

import { AuthCard } from '#/components/auth/auth-page';

type CodeChange = (event: ChangeEvent<HTMLInputElement>) => void;

interface CodeStepProps {
  email: string;
  onCode: (code: string) => Promise<string | undefined>;
  onResend: () => Promise<string | undefined>;
  onDifferentEmail: () => void;
}

const useCodeStep = ({ onCode, onResend }: Pick<CodeStepProps, 'onCode' | 'onResend'>) => {
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string>();
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);
  const [pending, setPending] = useState(false);

  const change = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setCode(event.target.value.replaceAll(/\D/gu, '').slice(0, 6));
  }, []);

  const send = useCallback(async () => {
    setPending(true);
    setResent(false);
    setProblem(await onCode(code));
    setPending(false);
  }, [code, onCode]);

  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      void send();
    },
    [send],
  );

  const sendAgain = useCallback(async () => {
    setResending(true);
    setCode('');
    const message = await onResend();
    setProblem(message);
    setResent(message === undefined);
    setResending(false);
  }, [onResend]);

  const resend = useCallback(() => {
    void sendAgain();
  }, [sendAgain]);

  return { code, problem, resent, resending, pending, change, submit, resend };
};

const CodeField = ({ code, onChange }: { code: string; onChange: CodeChange }) => (
  <div className="flex flex-col gap-2">
    <label className="text-sm font-medium" htmlFor="code">
      Code
    </label>
    <InputGroup>
      <InputGroupInput
        autoComplete="one-time-code"
        autoFocus
        id="code"
        inputMode="numeric"
        name="code"
        onChange={onChange}
        pattern="[0-9]{6}"
        required
        value={code}
      />
    </InputGroup>
  </div>
);

export const CodeStep = ({ email, onCode, onResend, onDifferentEmail }: CodeStepProps) => {
  const { code, problem, resent, resending, pending, change, submit, resend } = useCodeStep({
    onCode,
    onResend,
  });

  return (
    <AuthCard title="Check your email" description={`We sent a 6-digit code to ${email}.`}>
      <form className="flex flex-col gap-6" onSubmit={submit}>
        <CodeField code={code} onChange={change} />
        {problem === undefined ? null : (
          <p className="text-destructive text-sm" role="alert">
            {problem}
          </p>
        )}
        {resent ? (
          <output className="text-muted-foreground text-sm">A new code is on its way.</output>
        ) : null}
        <Button disabled={pending || code.length !== 6} size="lg" type="submit">
          Continue
        </Button>
      </form>
      <div className="flex justify-between">
        <Button disabled={resending} onClick={resend} size="sm" type="button" variant="ghost">
          Resend code
        </Button>
        <Button onClick={onDifferentEmail} size="sm" type="button" variant="ghost">
          Use a different email
        </Button>
      </div>
    </AuthCard>
  );
};
