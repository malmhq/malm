import { noop } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { z } from 'zod';

import { SecretsTab } from '#/features/settings-secrets/secrets-tab';
import { secretsQuery } from '#/lib/api-client';

export const Route = createFileRoute('/_authenticated/settings/secrets')({
  // The dialog a link from the CLI opens.
  validateSearch: z.object({ add: z.string().optional() }),
  // Not awaited: the tab draws its own loading state. Runs on hover too.
  loader: ({ context }) => {
    void context.queryClient.query(secretsQuery(context.api, context.organizationId)).catch(noop);
  },
  component: SecretsTab,
});
