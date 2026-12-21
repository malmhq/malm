import { Button, InputGroup, InputGroupInput } from '@malmhq/design-system';
import type { ChangeEvent, SubmitEvent } from 'react';
import { useCallback, useState } from 'react';

import { SignInShell } from '#/features/sign-in/sign-in-shell';

interface CodeStepProps {
  email: string;
  onCode: (code: string) => Promise<string | undefined>;
  onResend: () => Promise<string | undefined>;
  onDifferentEmail: () => void;
}

export const CodeStep = ({ email, onCode, onResend, onDifferentEmail }: CodeStepProps) => {
  const [code, setCode] = useState('');
  const [problem, setProblem] = useState<string>();
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);
  const [pending, setPending] = useState(false);

  const change = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setCode(event.target.value.replaceAll(/\D/gu, '').slice(0, 6));
  }, []);

  const submit = useCallback(
    async (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      setPending(true);
      setResent(false);
      setProblem(await onCode(code));
      setPending(false);
    },
    [code, onCode],
  );

  const resend = useCallback(async () => {
    setResending(true);
    setCode('');
    const message = await onResend();
    setProblem(message);
    setResent(message === undefined);
    setResending(false);
  }, [onResend]);

  return (
    <SignInShell title="Check your email" description={`We sent a 6-digit code to ${email}.`}>
      <form className="flex flex-col gap-6" onSubmit={submit}>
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
              onChange={change}
              pattern="[0-9]{6}"
              required
              value={code}
            />
          </InputGroup>
        </div>
        {problem === undefined ? null : (
          <p className="text-destructive text-sm" role="alert">
            {problem}
          </p>
        )}
        {resent ? (
          <p className="text-muted-foreground text-sm" role="status">
            A new code is on its way.
          </p>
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
    </SignInShell>
  );
};
