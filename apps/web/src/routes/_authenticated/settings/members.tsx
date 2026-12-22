import { createFileRoute } from '@tanstack/react-router';

import { MembersTab } from '#/features/settings-members/members-tab';

export const Route = createFileRoute('/_authenticated/settings/members')({
  component: MembersTab,
});
