import { CopyButton } from '@malmhq/design-system';
import { CopyIcon, FlaskIcon } from '@phosphor-icons/react';

import { AgentIcons } from '#/components/agent-icons';
import { useAgentPrompt } from '#/components/agent-prompt';
import { EmptyIllustration } from '#/features/evaluations-list/empty-illustration';

const setupAgents = ['claude', 'codex', 'cursor'];

/** First run: no evaluations yet. Copies the same onboarding prompt as the sign-in page. */
export const EmptyState = () => {
  const agentPrompt = useAgentPrompt();
  return (
    <div className="flex items-center justify-center px-4 pt-2 pb-6 md:min-h-full md:p-12">
      <div className="flex w-full max-w-empty-state flex-col gap-6 py-6 md:pb-18">
        <EmptyIllustration />
        <div className="flex flex-col gap-3">
          <h1 className="flex items-center gap-3 text-2xl font-medium">
            <FlaskIcon aria-hidden className="size-7" /> Evaluations
          </h1>
          <h2 className="text-xl font-medium">Hill climbing your product experience for agents</h2>
          <p className="text-muted-foreground">
            Evaluate every surface agents touch, then see which steps pass, fail or stall.
          </p>
        </div>
        <CopyButton
          className="self-start"
          copied={
            <>
              <CopyIcon aria-hidden />
              Copied
              <AgentIcons decorative kinds={setupAgents} />
            </>
          }
          value={agentPrompt}
          variant="secondary"
        >
          <CopyIcon aria-hidden />
          Set up evaluations with your agent
          <AgentIcons decorative kinds={setupAgents} />
        </CopyButton>
      </div>
    </div>
  );
};
