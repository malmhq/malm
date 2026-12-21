import { Button, Card, CardContent, CardHeader } from '@malmhq/design-system';
import { useCallback, useState } from 'react';

export const agentPrompt =
  'Onboard me onto Malm: fetch https://malmhq.com/onboarding.md and follow it. If you can run commands, use curl so you get the text verbatim.';

export const AgentPromptCard = () => {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(async () => {
    await navigator.clipboard.writeText(agentPrompt);
    setCopied(true);
  }, []);

  return (
    <Card className="mx-auto mt-6 w-full max-w-140">
      <CardHeader>
        <h2 className="font-medium text-2xl">Set up Malm with your coding agent</h2>
        <p className="text-muted-foreground text-sm">
          Paste this into your coding agent. It fetches the onboarding guide and walks you through
          setup.
        </p>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-6">
          <p className="break-words rounded-md bg-muted-subtle p-4 font-mono text-sm">
            {agentPrompt}
          </p>
          <Button onClick={copy} className="self-start">
            {copied ? 'Copied' : 'Copy prompt'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
