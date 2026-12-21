import { Button, Card, CardContent, CardHeader } from '@malmhq/design-system';
import { createFileRoute } from '@tanstack/react-router';

import { AgentPromptCard } from '#/features/sign-in/agent-prompt-card';

export const Route = createFileRoute('/sign-in')({
  component: () => (
    <main className="bg-background p-8">
      <Card>
        <CardHeader>
          <h1 className="text-2xl">Sign in</h1>
        </CardHeader>
        <CardContent>
          <Button>Continue</Button>
        </CardContent>
      </Card>
      <AgentPromptCard />
    </main>
  ),
});
