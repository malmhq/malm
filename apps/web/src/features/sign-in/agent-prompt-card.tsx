import { Button, Card, CardContent, CardHeader } from '@malmhq/design-system';
import { useCallback, useState } from 'react';

export const agentPrompt =
  'Onboard me onto Malm: fetch https://malmhq.com/onboarding.md and follow it. If you can run commands, use curl so you get the text verbatim.';

export const AgentPromptCard = () => {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(async () => {
    await navigator.clipboard.writeText(agentPrompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, []);

  return (
    <Card>
      <CardHeader>
        <h2 className="text-lg">Let your agent set up Malm</h2>
      </CardHeader>
      <CardContent>
        <div className="flex flex-col gap-4">
          <p className="rounded-md bg-muted p-4 font-mono text-sm">{agentPrompt}</p>
          <Button onClick={copy} className="self-start">
            {copied ? 'Copied' : 'Copy prompt'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
};
