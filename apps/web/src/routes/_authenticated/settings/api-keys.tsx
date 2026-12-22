import { createFileRoute } from '@tanstack/react-router';

import { ApiKeysTab } from '#/features/settings-api-keys/api-keys-tab';

export const Route = createFileRoute('/_authenticated/settings/api-keys')({
  component: ApiKeysTab,
});
