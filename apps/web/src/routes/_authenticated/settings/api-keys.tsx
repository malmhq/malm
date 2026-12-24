import { noop } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { ApiKeysTab } from '#/features/settings-api-keys/api-keys-tab';
import { apiKeysQuery } from '#/lib/api-client';

export const Route = createFileRoute('/_authenticated/settings/api-keys')({
  // Not awaited: the tab draws its own loading state. Runs on hover too.
  loader: ({ context }) => {
    void context.queryClient.query(apiKeysQuery(context.api, context.organizationId)).catch(noop);
  },
  component: ApiKeysTab,
});
