import { createFileRoute } from '@tanstack/react-router';

import { SecretsTab } from '#/features/settings-secrets/secrets-tab';

export const Route = createFileRoute('/_authenticated/settings/secrets')({
  component: SecretsTab,
});
