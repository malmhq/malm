import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@malmhq/design-system';
import { CaretDownIcon, CheckIcon } from '@phosphor-icons/react';
import { useCallback } from 'react';

import { InitialsAvatar } from '#/components/initials-avatar';
import { SettingsItemRow } from '#/components/settings/settings-group';
import { displayName, roleLabels, shownRole } from '#/features/settings-members/members-data';
import type { Member, Role } from '#/features/settings-members/members-data';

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

const RoleMenu = ({
  member,
  onChangeRole,
  onRemove,
}: {
  member: Member;
  onChangeRole: (member: Member, role: Role) => void;
  onRemove: (member: Member) => void;
}) => {
  const current = shownRole(member.role);
  const change = useCallback(
    (role: Role) => {
      // Choosing the shown role changes nothing: an owner shown as "Admin" stays an owner.
      if (role !== current) {
        onChangeRole(member, role);
      }
    },
    [current, member, onChangeRole],
  );
  const remove = useCallback(() => {
    onRemove(member);
  }, [member, onRemove]);
  return (
    <DropdownMenu>
      {/* Figma's filled trigger: the box gives it the fill and the size, as FilledSelect does. */}
      <div className="shrink-0 rounded-md bg-background px-0.5 py-px">
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="sm" aria-label={`Role of ${member.user.email}`}>
            <span className="font-normal">{roleLabels[current]}</span>
            <CaretDownIcon aria-hidden className="ml-2.5" />
          </Button>
        </DropdownMenuTrigger>
      </div>
      <DropdownMenuContent align="end" sideOffset={7} className="w-58">
        <RoleItem role="admin" current={current} onSelect={change} />
        <RoleItem role="member" current={current} onSelect={change} />
        <DropdownMenuSeparator />
        <DropdownMenuItem inset onSelect={remove}>
          <span className="text-status-failure">Remove from organization</span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const MemberRow = ({
  member,
  isYou,
  canManage,
  onChangeRole,
  onRemove,
}: {
  member: Member;
  isYou: boolean;
  canManage: boolean;
  onChangeRole: (member: Member, role: Role) => void;
  onRemove: (member: Member) => void;
}) => {
  const name = displayName(member.user);
  return (
    <SettingsItemRow
      lead={
        <InitialsAvatar
          email={member.user.email}
          name={member.user.name}
          className="size-10 bg-background text-foreground"
        />
      }
      title={isYou ? `${name} (you)` : name}
      description={member.user.email}
    >
      {canManage ? (
        <RoleMenu member={member} onChangeRole={onChangeRole} onRemove={onRemove} />
      ) : (
        <span className="text-sm text-muted-foreground">{roleLabels[shownRole(member.role)]}</span>
      )}
    </SettingsItemRow>
  );
};
