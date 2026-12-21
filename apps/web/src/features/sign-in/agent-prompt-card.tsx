import { Card, CardContent, CardHeader } from '@malmhq/design-system';
import { CopyIcon } from '@phosphor-icons/react';

import { agentPrompt, CopyAgentPrompt } from '#/components/copy-agent-prompt';

export const AgentPromptCard = () => (
  <Card className="mx-auto mt-6 w-full max-w-140">
    <CardHeader>
      <h2 className="text-2xl font-medium">Set up Malm with your coding agent</h2>
      <p className="text-muted-foreground text-sm">
        Paste this into your coding agent. It fetches the onboarding guide and walks you through
        setup.
      </p>
    </CardHeader>
    <CardContent>
      <div className="flex flex-col gap-6">
        <p className="bg-muted-subtle rounded-md p-4 font-mono text-sm break-words">
          {agentPrompt}
        </p>
        <CopyAgentPrompt className="self-start" icon={<CopyIcon />} label="Copy prompt" />
      </div>
    </CardContent>
  </Card>
);
