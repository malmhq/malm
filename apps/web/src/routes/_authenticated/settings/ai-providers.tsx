import { noop } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { AiProvidersTab } from '#/features/settings-ai-providers/ai-providers-tab';
import { aiProvidersQuery } from '#/lib/api-client';

export const Route = createFileRoute('/_authenticated/settings/ai-providers')({
  // The dialog a link from the CLI opens.
  validateSearch: z.object({ connect: z.string().optional() }),
  // Not awaited: the tab draws its own loading state. Runs on hover too.
  loader: ({ context }) => {
    void context.queryClient
      .query(aiProvidersQuery(context.api, context.organizationId))
      .catch(noop);
  },
  component: AiProvidersTab,
});
