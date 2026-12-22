import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@malmhq/design-system';
import { useMutation } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useCallback, useState } from 'react';
import type { ChangeEvent, SyntheticEvent } from 'react';
import { z } from 'zod';

import { SettingsDialog } from '#/components/settings/settings-dialog';
import { FormInput } from '#/components/ui/form-input';
import { roleLabels, useRefreshMembers } from '#/features/settings-members/members-data';
import type { Role } from '#/features/settings-members/members-data';

const routeApi = getRouteApi('/_authenticated/settings/members');

const separator = /[\s,;]+/u;

// `mail` is there only on a server that sends mail.
const mailOutcomes = ['sent', 'failed'] as const;
const invitedSchema = z.object({ id: z.string(), mail: z.enum(mailOutcomes).optional() });

/** What the admin still has to do after an invitation: copy its link, or learn the mail failed. */
export interface InviteNotice {
  email: string;
  link?: string;
}

const useInvite = () => {
  const { authClient, organizationId } = routeApi.useRouteContext();
  return useMutation({
    mutationFn: async ({ emails, role }: { emails: string[]; role: Role }) => {
      const notices: InviteNotice[] = [];
      const failed: { email: string; message: string }[] = [];
      const inviteOne = async (email: string) => {
        const { data, error } = await authClient.organization.inviteMember({
          email,
          role,
          organizationId,
        });
        if (error !== null) {
          failed.push({
            email,
            message:
              error.code === 'USER_IS_ALREADY_A_MEMBER_OF_THIS_ORGANIZATION'
                ? `${email} is already a member.`
                : `${email}: ${error.message ?? 'Could not send the invite.'}`,
          });
          return;
        }
        const { id, mail } = invitedSchema.parse(data);
        if (mail === undefined) {
          const link = `${window.location.origin}/accept-invitation?id=${encodeURIComponent(id)}`;
          notices.push({ email, link });
        } else if (mail === 'failed') {
          notices.push({ email });
        }
      };
      await Promise.all(emails.map(inviteOne));
      return { notices, failed };
    },
  });
};

const RoleField = ({ role, onChange }: { role: Role; onChange: (role: Role) => void }) => {
  const handleValueChange = useCallback(
    (value: string) => {
      onChange(value === 'admin' ? 'admin' : 'member');
    },
    [onChange],
  );
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-foreground">Role</span>
      <Select value={role} onValueChange={handleValueChange}>
        <SelectTrigger aria-label="Role" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="admin">{roleLabels.admin}</SelectItem>
          <SelectItem value="member">{roleLabels.member}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
};

const useInviteForm = (onClose: () => void, onDone: (notices: InviteNotice[]) => void) => {
  const { organizationId } = routeApi.useRouteContext();
  const refresh = useRefreshMembers(organizationId);
  const invite = useInvite();
  const [text, setText] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [error, setError] = useState<string>();
  // A repeated address would be invited twice, and the second would cancel the first link.
  const emails = [...new Set(text.toLowerCase().split(separator).filter(Boolean))];
  const handleType = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setText(event.target.value);
    setError(undefined);
  }, []);
  const handleSend = () => {
    invite.mutate(
      { emails, role },
      {
        onSuccess: ({ notices, failed }) => {
          // The refused addresses stay in the field to be corrected.
          setText(failed.map(({ email }) => email).join(', '));
          setError(failed[0]?.message);
          onDone(notices);
          if (failed.length === 0) {
            onClose();
          }
          void refresh();
        },
        onError: (cause) => {
          setError(cause.message);
        },
      },
    );
  };
  const handleSubmit = (event: SyntheticEvent) => {
    event.preventDefault();
    handleSend();
  };
  const disabled = emails.length === 0 || error !== undefined || invite.isPending;
  return { text, role, error, disabled, handleRole: setRole, handleType, handleSend, handleSubmit };
};

/** Mounted only while open, so each opening starts empty. */
export const InviteDialog = ({
  onClose,
  onInvited,
}: {
  onClose: () => void;
  onInvited: (notices: InviteNotice[]) => void;
}) => {
  const form = useInviteForm(onClose, onInvited);
  return (
    <SettingsDialog
      open
      onOpenChange={onClose}
      title="Invite members"
      action={
        <Button size="sm" disabled={form.disabled} onClick={form.handleSend}>
          Send invite
        </Button>
      }
    >
      <form className="flex flex-col gap-4" onSubmit={form.handleSubmit}>
        <div className="flex flex-col gap-1.5">
          <label className="text-sm font-medium text-foreground" htmlFor="invite-emails">
            Emails
          </label>
          <FormInput
            id="invite-emails"
            value={form.text}
            onChange={form.handleType}
            aria-invalid={form.error !== undefined}
            aria-describedby="invite-emails-note"
          />
          {form.error === undefined ? (
            <p id="invite-emails-note" className="text-xs text-muted-foreground">
              Separate with commas.
            </p>
          ) : (
            <p id="invite-emails-note" role="alert" className="text-xs text-status-failure">
              {form.error}
            </p>
          )}
        </div>
        <RoleField role={form.role} onChange={form.handleRole} />
      </form>
    </SettingsDialog>
  );
};
