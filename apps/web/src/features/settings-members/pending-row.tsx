import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@malmhq/design-system';
import { ClockIcon, DotsThreeIcon, EnvelopeSimpleIcon, UserIcon } from '@phosphor-icons/react';
import { useCallback } from 'react';

import { HeaderChip } from '#/components/page-header';
import { SettingsItemRow } from '#/components/settings/settings-group';
import { roleLabels, shownRole } from '#/features/settings-members/members-data';
import type { PendingInvite } from '#/features/settings-members/members-data';
import { formatDay } from '#/lib/format';

const MoreMenu = ({
  invitationId,
  onCancel,
}: {
  invitationId: string;
  onCancel: (invitationId: string) => void;
}) => {
  const cancel = useCallback(() => {
    onCancel(invitationId);
  }, [invitationId, onCancel]);
  return (
    <DropdownMenu>
      <div className="shrink-0 rounded-md bg-background">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm">
            <DotsThreeIcon aria-hidden />
            More
          </Button>
        </DropdownMenuTrigger>
      </div>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={cancel}>Cancel invite</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const PendingRow = ({
  invite,
  onCancel,
}: {
  invite: PendingInvite;
  onCancel: (invitationId: string) => void;
}) => (
  <SettingsItemRow
    lead={
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background">
        <EnvelopeSimpleIcon aria-hidden className="size-5" />
      </span>
    }
    title={invite.email}
    description={
      <span className="flex flex-wrap gap-1.5">
        <HeaderChip className="bg-background" icon={<UserIcon aria-hidden />}>
          {roleLabels[shownRole(invite.role)]}
        </HeaderChip>
        <HeaderChip className="bg-background" icon={<ClockIcon aria-hidden />}>
          Invited {formatDay(invite.createdAt)}
        </HeaderChip>
      </span>
    }
  >
    {/* Only a manager's list carries the id. */}
    {invite.id === undefined ? null : <MoreMenu invitationId={invite.id} onCancel={onCancel} />}
  </SettingsItemRow>
);
