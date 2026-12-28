import { noop } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { SandboxesTab } from '#/features/settings-sandboxes/sandboxes-tab';
import { sandboxQuery } from '#/lib/api-client';

export const Route = createFileRoute('/_authenticated/settings/sandboxes')({
  // The dialog a link from the CLI opens.
  validateSearch: z.object({ connect: z.string().optional() }),
  // Not awaited: the tab draws its own loading state. Runs on hover too.
  loader: ({ context }) => {
    void context.queryClient.query(sandboxQuery(context.api, context.organizationId)).catch(noop);
  },
  component: SandboxesTab,
});
