import { CopyIcon, FlaskIcon } from '@phosphor-icons/react';

import { AgentIcons } from '#/components/agent-icons';
import { CopyAgentPrompt } from '#/components/copy-agent-prompt';
import { EmptyIllustration } from '#/features/evaluations-list/empty-illustration';

const setupAgents = ['claude', 'codex', 'cursor'];

/** First run: no evaluations yet. Copies the same onboarding prompt as the sign-in page. */
export const EmptyState = () => (
  <div className="flex items-center justify-center px-4 pt-2 pb-6 md:min-h-dvh md:py-12 md:pr-48.5 md:pl-8">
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
      <CopyAgentPrompt
        className="self-start"
        icon={<CopyIcon aria-hidden />}
        label="Set up evaluations with your agent"
        variant="secondary"
      >
        <AgentIcons decorative kinds={setupAgents} />
      </CopyAgentPrompt>
    </div>
  </div>
);
