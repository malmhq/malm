import { Button } from '@malmhq/design-system';
import { CopyIcon, FlaskIcon } from '@phosphor-icons/react';
import { useCallback, useState } from 'react';

import { AgentIcons } from '#/components/agent-icons';
import { EmptyIllustration } from '#/features/evaluations-list/empty-illustration';
import { agentPrompt } from '#/features/sign-in/agent-prompt-card';

const setupAgents = ['claude', 'codex', 'opencode'];

/** First run: no evaluations yet. Copies the same onboarding prompt as the sign-in page. */
export const EmptyState = () => {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(async () => {
    await navigator.clipboard.writeText(agentPrompt);
    setCopied(true);
  }, []);

  return (
    <div className="flex items-center justify-center px-4 py-12 md:min-h-dvh md:px-8">
      <div className="flex w-full max-w-125 flex-col gap-6 py-6">
        <EmptyIllustration />
        <div className="flex flex-col gap-3">
          <h1 className="flex items-center gap-2 text-2xl font-medium">
            <FlaskIcon aria-hidden className="size-7" /> Evaluations
          </h1>
          <h2 className="text-xl font-medium">Hill climbing your product experience for agents</h2>
          <p className="text-muted-foreground">
            Evaluate every surface agents touch, then see which steps pass, fail or stall.
          </p>
        </div>
        <Button className="self-start" onClick={copy} variant="secondary">
          <CopyIcon aria-hidden /> {copied ? 'Copied' : 'Set up evaluations with your agent'}
          <AgentIcons kinds={setupAgents} />
        </Button>
      </div>
    </div>
  );
};
