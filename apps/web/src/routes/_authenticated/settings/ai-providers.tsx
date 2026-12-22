import { createFileRoute } from '@tanstack/react-router';

import { AiProvidersTab } from '#/features/settings-ai-providers/ai-providers-tab';

export const Route = createFileRoute('/_authenticated/settings/ai-providers')({
  component: AiProvidersTab,
});
