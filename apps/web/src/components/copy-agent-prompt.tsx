import { Button } from '@malmhq/design-system';
import type { ComponentProps, ReactNode } from 'react';
import { useCallback, useState } from 'react';

export const agentPrompt =
  'Onboard me onto Malm: fetch https://malmhq.com/onboarding.md and follow it. If you can run commands, use curl so you get the text verbatim.';

/** Copies the onboarding prompt for a coding agent; shows "Copied" afterwards. */
export const CopyAgentPrompt = ({
  icon,
  label,
  children,
  ...props
}: Omit<ComponentProps<typeof Button>, 'onClick'> & { icon: ReactNode; label: string }) => {
  const [copied, setCopied] = useState(false);
  const write = useCallback(async () => {
    await navigator.clipboard.writeText(agentPrompt);
    setCopied(true);
  }, []);
  const copy = useCallback(() => {
    void write();
  }, [write]);
  const text = copied ? 'Copied' : label;
  return (
    <Button {...props} onClick={copy}>
      {icon}
      {text}
      {children}
    </Button>
  );
};
