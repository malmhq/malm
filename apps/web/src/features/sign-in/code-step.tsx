import { Button, Card, CardContent, CardHeader } from '@malmhq/design-system';
import { WarningCircleIcon } from '@phosphor-icons/react';
import type { SubmitEvent } from 'react';
import { useCallback, useState } from 'react';

import { AuthCard } from '#/components/auth/auth-page';
import { CodeInput } from '#/components/auth/code-input';
import { CODE_EXPIRED } from '#/features/sign-in/use-code-sign-in';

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

  return { code, problem, resent, resending, pending, setCode, submit, resend };
};

const ExpiredCard = ({ onResend, resending }: { onResend: () => void; resending: boolean }) => (
  <Card className="w-full max-w-100">
    <CardHeader>
      <div className="flex items-center gap-2">
        <WarningCircleIcon className="size-5 shrink-0 text-status-warning" />
        <h1 className="text-2xl font-medium">{CODE_EXPIRED}</h1>
      </div>
    </CardHeader>
    <CardContent>
      <Button className="w-full" disabled={resending} onClick={onResend} size="lg" type="button">
        Send a new code
      </Button>
    </CardContent>
  </Card>
);

const CodeField = ({
  code,
  onChange,
  problem,
}: {
  code: string;
  onChange: (code: string) => void;
  problem: string | undefined;
}) => (
  <div className="flex flex-col gap-2">
    <CodeInput autoFocus invalid={problem !== undefined} onChange={onChange} value={code} />
    {problem === undefined ? null : (
      <p className="text-xs text-destructive dark:text-error-strong" role="alert">
        {problem}
      </p>
    )}
  </div>
);

export const CodeStep = ({ email, onCode, onResend, onDifferentEmail }: CodeStepProps) => {
  const { code, problem, resent, resending, pending, setCode, submit, resend } = useCodeStep({
    onCode,
    onResend,
  });

  if (problem === CODE_EXPIRED) {
    return <ExpiredCard onResend={resend} resending={resending} />;
  }

  return (
    <AuthCard title="Check your email" description={`We sent a 6-digit code to ${email}`}>
      <form className="flex flex-col gap-6" onSubmit={submit}>
        <CodeField code={code} onChange={setCode} problem={problem} />
        {resent ? (
          <output className="text-sm text-muted-foreground">A new code is on its way.</output>
        ) : null}
        <Button disabled={pending || code.length !== 6} size="lg" type="submit">
          Continue
        </Button>
      </form>
      <div className="flex justify-between">
        <Button disabled={resending} onClick={resend} size="sm" type="button" variant="link">
          Resend code
        </Button>
        <Button onClick={onDifferentEmail} size="sm" type="button" variant="link">
          Use a different email
        </Button>
      </div>
    </AuthCard>
  );
};
