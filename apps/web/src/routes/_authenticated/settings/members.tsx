import { noop } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';

import { MembersTab } from '#/features/settings-members/members-tab';
import { membersQuery } from '#/features/settings-members/members-data';

export const Route = createFileRoute('/_authenticated/settings/members')({
  // Not awaited: the tab draws its own loading state. Runs on hover too.
  loader: ({ context }) => {
    void context.queryClient
      .query(membersQuery(context.authClient, context.organizationId))
      .catch(noop);
  },
  component: MembersTab,
});
