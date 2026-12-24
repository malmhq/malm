import { Button, CopyButton, PanelCard } from '@malmhq/design-system';
import { CopyIcon } from '@phosphor-icons/react';

import { AgentMark } from '#/components/agent-icons';
import { useAgentPrompt } from '#/components/agent-prompt';

// In the order Figma draws them in each place.
const pillKinds = ['claude', 'opencode', 'cursor', 'codex'];
const worksWithKinds = ['claude', 'codex', 'opencode', 'cursor'];

/** Opens the agent prompt, under the sign-in card. */
export const AgentSignUpButton = ({ onClick }: { onClick: () => void }) => (
  <Button onClick={onClick} size="lg" type="button" variant="outline">
    <span className="flex items-center gap-1">
      {pillKinds.map((kind) => (
        <AgentMark
          className={kind === 'opencode' ? 'h-4 w-3.25' : 'size-4'}
          decorative
          key={kind}
          kind={kind}
          tone="pill"
        />
      ))}
    </span>
    Let your agent sign up
  </Button>
);

/** The agent prompt card: the onboarding prompt with a copy button. */
export const AgentPromptCard = ({ onSkip }: { onSkip: () => void }) => {
  const agentPrompt = useAgentPrompt();
  return (
    <PanelCard
      className="max-w-140"
      description="Paste this into your coding agent."
      roomy
      title="Set up Malm with your coding agent"
    >
      <p className="rounded-md bg-muted-subtle p-4 font-mono text-sm font-normal break-words dark:bg-transparent">
        {agentPrompt}
      </p>
      <div className="flex gap-2">
        <CopyButton
          copied={
            <>
              <CopyIcon />
              Copied
            </>
          }
          value={agentPrompt}
        >
          <CopyIcon />
          Copy prompt
        </CopyButton>
        <Button onClick={onSkip} type="button" variant="ghost">
          Skip, I will do it myself
        </Button>
      </div>
      <div className="flex items-center gap-2">
        <p className="text-xs text-muted-foreground">Works with</p>
        {worksWithKinds.map((kind) => (
          <AgentMark
            className={kind === 'opencode' ? 'h-5 w-4' : 'size-4'}
            decorative
            key={kind}
            kind={kind}
            tone="works-with"
          />
        ))}
      </div>
    </PanelCard>
  );
};
