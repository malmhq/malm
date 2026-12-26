import {
  Badge,
  Button,
  CopyButton,
  FormDialog,
  InputField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@malmhq/design-system';
import { CopyIcon, LockKeyIcon, PlusIcon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import type { SubmitEvent } from 'react';
import { useCallback, useId, useState } from 'react';

import type { useApiKeys } from '#/features/settings-api-keys/api-keys';
import { assertOk } from '#/lib/error-message';
import { formText } from '#/lib/format';

const formId = 'create-api-key';
const nameMaxLength = 32;
const never = 'never';
const lifetimes = [
  ['30', '30 days'],
  ['90', '90 days'],
  ['365', '365 days'],
  [never, 'No expiry'],
] as const;

const useCreateKey = ({
  client,
  organizationId,
  reload,
  onStart,
}: ReturnType<typeof useApiKeys> & { onStart: () => void }) => {
  const [open, setOpen] = useState(false);
  // `gcTime: 0`: the secret leaves memory with the dialog.
  const create = useMutation({
    mutationFn: async (body: { name: string; expires_in_days: number | null }) => {
      const response = await client.POST('/v1/orgs/{orgId}/api-keys', {
        params: { path: { orgId: organizationId } },
        body,
      });
      assertOk(response);
      return response.data;
    },
    gcTime: 0,
    onSuccess: reload,
  });
  const { mutate, reset } = create;
  const start = useCallback(() => {
    onStart();
    setOpen(true);
  }, [onStart]);
  const close = useCallback(
    (next: boolean) => {
      if (!next) {
        setOpen(false);
        reset();
      }
    },
    [reset],
  );
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const lifetime = formText(form, 'lifetime');
      mutate({
        name: formText(form, 'name'),
        expires_in_days: lifetime === never ? null : Number(lifetime),
      });
    },
    [mutate],
  );
  return { open, start, close, submit, create };
};

const CopyKeyDialog = ({
  secret,
  onOpenChange,
}: {
  secret: string;
  onOpenChange: (open: boolean) => void;
}) => {
  const done = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);
  const doneButton = (
    <Button size="sm" onClick={done}>
      Done
    </Button>
  );
  return (
    <FormDialog
      open
      onOpenChange={onOpenChange}
      title="Copy your key"
      cancel={false}
      action={doneButton}
    >
      <div className="flex flex-col items-start gap-3">
        <div className="flex w-full items-center gap-2 rounded-inset bg-muted py-2 pr-2 pl-3">
          <span className="min-w-0 flex-1 truncate font-mono text-sm text-foreground">
            {secret}
          </span>
          <CopyButton value={secret} variant="surface" size="sm">
            <CopyIcon aria-hidden />
            Copy
          </CopyButton>
        </div>
        <Badge variant="chip">
          <LockKeyIcon aria-hidden />
          Shown once
        </Badge>
      </div>
    </FormDialog>
  );
};

const LifetimeField = () => {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium text-foreground" htmlFor={id}>
        Expires
      </label>
      <Select name="lifetime" defaultValue="90">
        <SelectTrigger id={id} variant="form" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {lifetimes.map(([value, label]) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
};

/** "Create key", the name dialog, then the one time the key value is shown. */
export const CreateKey = (props: Parameters<typeof useCreateKey>[0]) => {
  const { open, start, close, submit, create } = useCreateKey(props);
  const createButton = (
    <Button size="sm" type="submit" form={formId} disabled={create.isPending}>
      Create key
    </Button>
  );
  return (
    <>
      <Button size="sm" onClick={start}>
        <PlusIcon aria-hidden />
        Create key
      </Button>
      {create.data === undefined ? (
        <FormDialog open={open} onOpenChange={close} title="Create API key" action={createButton}>
          <form id={formId} className="flex flex-col gap-4" onSubmit={submit}>
            <InputField
              label="Name"
              name="name"
              required
              maxLength={nameMaxLength}
              autoComplete="off"
              error={create.error?.message}
            />
            <LifetimeField />
          </form>
        </FormDialog>
      ) : (
        <CopyKeyDialog secret={create.data.key} onOpenChange={close} />
      )}
    </>
  );
};
