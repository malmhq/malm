import { createFileRoute } from '@tanstack/react-router';

import { SandboxesTab } from '#/features/settings-sandboxes/sandboxes-tab';

export const Route = createFileRoute('/_authenticated/settings/sandboxes')({
  component: SandboxesTab,
});
