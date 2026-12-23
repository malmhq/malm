import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ItemRow,
} from '@malmhq/design-system';
import { ClockIcon, DotsThreeIcon, EnvelopeSimpleIcon, UserIcon } from '@phosphor-icons/react';
import { useCallback } from 'react';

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
      <DropdownMenuTrigger asChild>
        <Button variant="surface" size="sm">
          <DotsThreeIcon aria-hidden />
          More
        </Button>
      </DropdownMenuTrigger>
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
  <ItemRow
    lead={
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background">
        <EnvelopeSimpleIcon aria-hidden className="size-5" />
      </span>
    }
    title={invite.email}
    description={
      <span className="flex flex-wrap gap-1.5">
        <Badge variant="chip-background">
          <UserIcon aria-hidden />
          {roleLabels[shownRole(invite.role)]}
        </Badge>
        <Badge variant="chip-background">
          <ClockIcon aria-hidden />
          Invited {formatDay(invite.createdAt)}
        </Badge>
      </span>
    }
  >
    {/* Only a manager's list carries the id. */}
    {invite.id === undefined ? null : <MoreMenu invitationId={invite.id} onCancel={onCancel} />}
  </ItemRow>
);
