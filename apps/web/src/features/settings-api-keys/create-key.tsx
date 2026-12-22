import { Button } from '@malmhq/design-system';
import { CopyIcon, LockKeyIcon, PlusIcon } from '@phosphor-icons/react';
import { useMutation } from '@tanstack/react-query';
import type { SubmitEvent } from 'react';
import { useCallback, useState } from 'react';

import { HeaderChip } from '#/components/page-header';
import { SettingsDialog } from '#/components/settings/settings-dialog';
import { FormInput } from '#/components/ui/form-input';
import type { useApiKeys } from '#/features/settings-api-keys/api-keys';
import { errorMessage } from '#/lib/error-message';
import { formText } from '#/lib/format';

const formId = 'create-api-key';
const nameMaxLength = 32;

const useCreateKey = ({
  client,
  organizationId,
  reload,
  onStart,
}: ReturnType<typeof useApiKeys> & { onStart: () => void }) => {
  const [open, setOpen] = useState(false);
  // `gcTime: 0`: the secret leaves memory with the dialog.
  const create = useMutation({
    mutationFn: async (name: string) => {
      const { data, error } = await client.POST('/v1/orgs/{orgId}/api-keys', {
        params: { path: { orgId: organizationId } },
        body: { name },
      });
      if (data === undefined) {
        throw new Error(errorMessage(error));
      }
      return data;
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
      const name = formText(new FormData(event.currentTarget), 'name');
      mutate(name);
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
  const copy = useCallback(() => {
    void navigator.clipboard.writeText(secret);
  }, [secret]);
  const done = useCallback(() => {
    onOpenChange(false);
  }, [onOpenChange]);
  const doneButton = (
    <Button size="sm" onClick={done}>
      Done
    </Button>
  );
  return (
    <SettingsDialog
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
          <Button variant="outline" size="sm" onClick={copy}>
            <CopyIcon aria-hidden />
            Copy
          </Button>
        </div>
        <HeaderChip icon={<LockKeyIcon aria-hidden />}>Shown once</HeaderChip>
      </div>
    </SettingsDialog>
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
        <SettingsDialog
          open={open}
          onOpenChange={close}
          title="Create API key"
          action={createButton}
        >
          <form id={formId} className="flex flex-col gap-1.5" onSubmit={submit}>
            <label className="text-sm font-medium text-foreground" htmlFor="api-key-name">
              Name
            </label>
            <FormInput
              id="api-key-name"
              name="name"
              required
              maxLength={nameMaxLength}
              autoComplete="off"
            />
            {create.error === null ? null : (
              <p role="alert" className="text-sm text-destructive">
                {create.error.message}
              </p>
            )}
          </form>
        </SettingsDialog>
      ) : (
        <CopyKeyDialog secret={create.data.key} onOpenChange={close} />
      )}
    </>
  );
};
