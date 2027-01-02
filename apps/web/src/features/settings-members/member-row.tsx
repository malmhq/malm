import {
  Button,
  ConfirmDialog,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  InitialsAvatar,
  ItemRow,
} from '@malmhq/design-system';
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react';
import { useCallback, useState } from 'react';

import { displayName, roleLabels, shownRole } from '#/features/settings-members/members-data';
import type { Member, Role } from '#/features/settings-members/members-data';

interface MemberRowProps {
  member: Member;
  isYou: boolean;
  canManage: boolean;
  onChangeRole: (member: Member, role: Role) => void;
  onRemove: (member: Member) => void;
}

const RoleItem = ({
  role,
  current,
  onSelect,
}: {
  role: Role;
  current: Role;
  onSelect: (role: Role) => void;
}) => {
  const select = useCallback(() => {
    onSelect(role);
  }, [onSelect, role]);
  return (
    <DropdownMenuItem inset onSelect={select}>
      {role === current ? (
        <CheckIcon aria-label="Current role" className="absolute left-2" />
      ) : null}
      {roleLabels[role]}
    </DropdownMenuItem>
  );
};

const DemoteDialog = ({
  open,
  onClose,
  onDemote,
}: {
  open: boolean;
  onClose: () => void;
  onDemote: () => void;
}) => {
  const handleConfirm = useCallback(() => {
    onDemote();
    onClose();
  }, [onDemote, onClose]);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onClose}
      title="Change your role to Member?"
      description="You lose admin access right away and can't give it back to yourself."
      confirmLabel="Change"
      onConfirm={handleConfirm}
    />
  );
};

const useRoleChange = ({
  member,
  isYou,
  onChangeRole,
}: Pick<MemberRowProps, 'member' | 'isYou' | 'onChangeRole'>) => {
  const [isAsking, setIsAsking] = useState(false);
  const current = shownRole(member.role);
  const change = useCallback(
    (role: Role) => {
      // Choosing the shown role changes nothing: an owner shown as "Admin" stays an owner.
      if (role === current) {
        return;
      }
      if (isYou && role === 'member') {
        setIsAsking(true);
        return;
      }
      onChangeRole(member, role);
    },
    [current, isYou, member, onChangeRole],
  );
  const handleDemote = useCallback(() => {
    onChangeRole(member, 'member');
  }, [member, onChangeRole]);
  const handleClose = useCallback(() => {
    setIsAsking(false);
  }, []);
  return { current, change, isAsking, handleDemote, handleClose };
};

const RoleMenu = ({ member, isYou, onChangeRole, onRemove }: Omit<MemberRowProps, 'canManage'>) => {
  const { current, change, isAsking, handleDemote, handleClose } = useRoleChange({
    member,
    isYou,
    onChangeRole,
  });
  const remove = useCallback(() => {
    onRemove(member);
  }, [member, onRemove]);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="surface" size="field" aria-label={`Role of ${member.user.email}`}>
            {roleLabels[current]}
            <CaretDownIcon aria-hidden className="text-muted-foreground opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={7} variant="borderless" className="w-58">
          <RoleItem role="admin" current={current} onSelect={change} />
          <RoleItem role="member" current={current} onSelect={change} />
          <DropdownMenuSeparator variant="subtle" />
          <DropdownMenuItem inset variant="failure" onSelect={remove}>
            Remove from organization
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DemoteDialog open={isAsking} onClose={handleClose} onDemote={handleDemote} />
    </>
  );
};

export const MemberRow = ({ member, isYou, canManage, onChangeRole, onRemove }: MemberRowProps) => {
  const name = displayName(member.user);
  return (
    <ItemRow
      lead={
        <InitialsAvatar
          email={member.user.email}
          name={member.user.name}
          variant="background"
          className="size-10"
        />
      }
      title={isYou ? `${name} (you)` : name}
      description={member.user.email}
    >
      {canManage ? (
        <RoleMenu member={member} isYou={isYou} onChangeRole={onChangeRole} onRemove={onRemove} />
      ) : (
        <span className="text-sm text-muted-foreground">{roleLabels[shownRole(member.role)]}</span>
      )}
    </ItemRow>
  );
};
