import { Button } from '@malmhq/design-system';
import { PlusIcon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { PageLoading } from '#/components/page-container';
import { ConfirmDialog } from '#/components/settings/settings-dialog';
import { SettingsCard, SettingsGroup, ViewOnlyChip } from '#/components/settings/settings-group';
import { InviteDialog } from '#/features/settings-members/invite-dialog';
import type { InviteNotice } from '#/features/settings-members/invite-dialog';
import { MemberRow } from '#/features/settings-members/member-row';
import {
  displayName,
  useMembers,
  useRefreshMembers,
} from '#/features/settings-members/members-data';
import type { Member, PendingInvite, Role } from '#/features/settings-members/members-data';
import { PendingRow } from '#/features/settings-members/pending-row';

const routeApi = getRouteApi('/_authenticated/settings/members');

type Change =
  | { kind: 'role'; member: Member; role: Role }
  | { kind: 'remove'; member: Member }
  | { kind: 'cancel'; invitationId: string };

/** Role changes, removals and cancellations; a refusal is the API's own line. */
const useChanges = () => {
  const { authClient, organizationId, userEmail } = routeApi.useRouteContext();
  const refresh = useRefreshMembers(organizationId);
  const request = async (change: Change) => {
    if (change.kind === 'role') {
      return await authClient.organization.updateMemberRole({
        memberId: change.member.id,
        role: change.role,
        organizationId,
      });
    }
    if (change.kind === 'remove') {
      return await authClient.organization.removeMember({
        memberIdOrEmail: change.member.id,
        organizationId,
      });
    }
    return await authClient.organization.cancelInvitation({ invitationId: change.invitationId });
  };
  return useMutation({
    mutationFn: async (change: Change) => {
      const { error } = await request(change);
      if (error !== null) {
        throw new Error(error.message ?? 'Could not save the change.');
      }
    },
    onSuccess: async (_data, change) => {
      // Someone who removed themselves has no screen here any more.
      if (change.kind === 'remove' && change.member.user.email === userEmail) {
        window.location.assign('/');
        return;
      }
      await refresh();
    },
  });
};

const Notices = ({ notices }: { notices: InviteNotice[] }) =>
  notices.map(({ email, link }) => (
    <p key={email} className="text-sm break-all text-muted-foreground">
      {link === undefined ? (
        `The email to ${email} did not go out.`
      ) : (
        <>
          Invite link for {email}: <span className="text-foreground select-all">{link}</span>
        </>
      )}
    </p>
  ));

const useInviteDialog = () => {
  const [isInviting, setIsInviting] = useState(false);
  const [notices, setNotices] = useState<InviteNotice[]>([]);
  const handleOpen = useCallback(() => {
    setNotices([]);
    setIsInviting(true);
  }, []);
  const handleClose = useCallback(() => {
    setIsInviting(false);
  }, []);
  return { isInviting, notices, handleOpen, handleClose, handleInvited: setNotices };
};

const RemoveDialog = ({
  member,
  open,
  onClose,
  onRemove,
  pending,
}: {
  member: Member | undefined;
  open: boolean;
  onClose: () => void;
  onRemove: (member: Member) => void;
  pending: boolean;
}) => {
  const { organizationName } = routeApi.useRouteContext();
  const name = member === undefined ? '' : displayName(member.user);
  const [firstName] = name.split(' ');
  const handleConfirm = useCallback(() => {
    if (member !== undefined) {
      onRemove(member);
      onClose();
    }
  }, [member, onRemove, onClose]);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onClose}
      title={`Remove ${name}?`}
      description={`${firstName} loses access to ${organizationName} right away. Their evaluations stay.`}
      confirmLabel="Remove"
      onConfirm={handleConfirm}
      pending={pending}
    />
  );
};

const PendingInvites = ({
  pending,
  onCancel,
}: {
  pending: PendingInvite[];
  onCancel: (invitationId: string) => void;
}) =>
  pending.length === 0 ? null : (
    <SettingsGroup title="Pending invites">
      <SettingsCard>
        {pending.map((invite) => (
          <PendingRow key={invite.email} invite={invite} onCancel={onCancel} />
        ))}
      </SettingsCard>
    </SettingsGroup>
  );

const useMemberActions = () => {
  const { mutate, error, isPending } = useChanges();
  // The member stays after closing, so the dialog keeps its words while it animates out.
  const [leaving, setLeaving] = useState<Member>();
  const [isRemoveOpen, setIsRemoveOpen] = useState(false);
  const handleAskRemove = useCallback((member: Member) => {
    setLeaving(member);
    setIsRemoveOpen(true);
  }, []);
  const handleChangeRole = useCallback(
    (member: Member, role: Role) => {
      mutate({ kind: 'role', member, role });
    },
    [mutate],
  );
  const handleRemove = useCallback(
    (member: Member) => {
      mutate({ kind: 'remove', member });
    },
    [mutate],
  );
  const handleCancel = useCallback(
    (invitationId: string) => {
      mutate({ kind: 'cancel', invitationId });
    },
    [mutate],
  );
  const handleCloseRemove = useCallback(() => {
    setIsRemoveOpen(false);
  }, []);
  return {
    error,
    isPending,
    leaving,
    isRemoveOpen,
    handleAskRemove,
    handleCloseRemove,
    handleChangeRole,
    handleRemove,
    handleCancel,
  };
};

const InviteAction = ({ onInvite }: { onInvite: () => void }) =>
  routeApi.useRouteContext().canManage ? (
    <Button size="sm" onClick={onInvite}>
      <PlusIcon aria-hidden />
      Invite
    </Button>
  ) : (
    <ViewOnlyChip />
  );

const MembersGroups = ({
  members,
  pending,
}: NonNullable<ReturnType<typeof useMembers>['data']>) => {
  const { canManage, userEmail } = routeApi.useRouteContext();
  const actions = useMemberActions();
  const dialog = useInviteDialog();
  return (
    <>
      <SettingsGroup title="Members" action={<InviteAction onInvite={dialog.handleOpen} />}>
        <SettingsCard>
          {members.map((member) => (
            <MemberRow
              key={member.id}
              member={member}
              isYou={member.user.email === userEmail}
              canManage={canManage}
              onChangeRole={actions.handleChangeRole}
              onRemove={actions.handleAskRemove}
            />
          ))}
        </SettingsCard>
        {actions.error === null ? null : (
          <p role="alert" className="text-sm text-status-failure">
            {actions.error.message}
          </p>
        )}
        <Notices notices={dialog.notices} />
      </SettingsGroup>
      <PendingInvites pending={pending} onCancel={actions.handleCancel} />
      {dialog.isInviting ? (
        <InviteDialog onClose={dialog.handleClose} onInvited={dialog.handleInvited} />
      ) : null}
      <RemoveDialog
        member={actions.leaving}
        open={actions.isRemoveOpen}
        onClose={actions.handleCloseRemove}
        onRemove={actions.handleRemove}
        pending={actions.isPending}
      />
    </>
  );
};

/** The members tab of Settings. */
export const MembersTab = () => {
  const { authClient, organizationId } = routeApi.useRouteContext();
  const { data, isError } = useMembers(authClient, organizationId);
  if (isError) {
    return <p className="text-sm text-muted-foreground">Members could not be loaded.</p>;
  }
  return data === undefined ? <PageLoading /> : <MembersGroups {...data} />;
};
