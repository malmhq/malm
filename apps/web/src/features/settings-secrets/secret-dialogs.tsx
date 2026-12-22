import { Button } from '@malmhq/design-system';
import { ArrowsClockwiseIcon, LockKeyIcon } from '@phosphor-icons/react';
import type { ChangeEvent, ComponentProps, SubmitEvent } from 'react';
import { useCallback, useId, useState } from 'react';

import { HeaderChip } from '#/components/page-header';
import { ConfirmDialog, SettingsDialog } from '#/components/settings/settings-dialog';
import { FormInput } from '#/components/ui/form-input';
import type { Secret, useSecrets } from '#/features/settings-secrets/use-secrets';
import { formText } from '#/lib/format';

type Secrets = ReturnType<typeof useSecrets>;
interface DialogProps {
  store: Secrets;
  onClose: () => void;
}

const Field = ({
  label,
  error,
  ...input
}: ComponentProps<'input'> & { label: string; error?: string | undefined }) => {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-medium text-foreground" htmlFor={id}>
        {label}
      </label>
      <FormInput
        {...input}
        aria-describedby={error === undefined ? undefined : `${id}-error`}
        aria-invalid={error !== undefined}
        id={id}
        required
        spellCheck={false}
      />
      {error === undefined ? null : (
        <p className="text-xs text-status-failure" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  );
};

/** What the server said when a save failed. */
const SaveError = ({ error }: { error: Error | null }) =>
  error === null ? null : (
    <p className="text-xs text-status-failure" role="alert">
      {error.message}
    </p>
  );

/** Sends the form as a new trial secret, sent only to the addresses typed. */
const useAddSecret = ({ store, onClose }: DialogProps, name: string) => {
  const { create } = store;
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      create.mutate(
        {
          name,
          value: formText(data, 'value'),
          destinations: formText(data, 'addresses')
            .split(',')
            .map((address) => address.trim())
            .filter(Boolean),
        },
        { onSuccess: onClose },
      );
    },
    [create, name, onClose],
  );
  return submit;
};

export const AddSecretDialog = ({ store, onClose }: DialogProps) => {
  const { create, secrets } = store;
  const form = useId();
  const [name, setName] = useState('');
  const changeName = useCallback((event: ChangeEvent<HTMLInputElement>) => {
    setName(event.target.value);
  }, []);
  // Only a secret this tab lists can be edited instead; the API refuses any other taken name.
  const taken = secrets.data?.items.some(
    (item) => item.name === name && item.use === 'trial' && item.status === 'active',
  );
  const submit = useAddSecret({ store, onClose }, name);
  return (
    <SettingsDialog
      action={
        <Button disabled={taken === true || create.isPending} form={form} size="sm" type="submit">
          Save secret
        </Button>
      }
      onOpenChange={onClose}
      open
      title="Add secret"
    >
      <form className="flex flex-col gap-4" id={form} onSubmit={submit}>
        <Field
          autoComplete="off"
          error={taken === true ? `${name} exists. Edit it instead.` : undefined}
          label="Name"
          name="name"
          onChange={changeName}
          value={name}
        />
        <Field autoComplete="new-password" label="Value" name="value" type="password" />
        <Field
          autoComplete="off"
          label="Allowed addresses"
          name="addresses"
          placeholder="https://api.stripe.com"
        />
        <HeaderChip className="w-fit" icon={<LockKeyIcon aria-hidden />}>
          Encrypted
        </HeaderChip>
        <SaveError error={create.error} />
      </form>
    </SettingsDialog>
  );
};

export const EditSecretDialog = ({ store, secret, onClose }: DialogProps & { secret: Secret }) => {
  const { replace } = store;
  const form = useId();
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      replace.mutate(
        { secret, value: formText(new FormData(event.currentTarget), 'value') },
        { onSuccess: onClose },
      );
    },
    [replace, secret, onClose],
  );
  return (
    <SettingsDialog
      action={
        <Button disabled={replace.isPending} form={form} size="sm" type="submit">
          Save value
        </Button>
      }
      onOpenChange={onClose}
      open
      title={`Edit ${secret.name}`}
    >
      <form className="flex flex-col gap-4" id={form} onSubmit={submit}>
        <Field autoComplete="new-password" label="New value" name="value" type="password" />
        <HeaderChip className="w-fit" icon={<ArrowsClockwiseIcon aria-hidden />}>
          Next trial uses the new value
        </HeaderChip>
        <SaveError error={replace.error} />
      </form>
    </SettingsDialog>
  );
};

/** A failed delete closes the dialog too: the tab shows what the server said. */
export const DeleteSecretDialog = ({
  store,
  secret,
  onClose,
}: DialogProps & { secret: Secret }) => {
  const { remove } = store;
  const confirm = useCallback(() => {
    remove.mutate(secret, { onSettled: onClose });
  }, [remove, secret, onClose]);
  return (
    <ConfirmDialog
      confirmLabel="Delete"
      description="Trials that use it will fail until you add it again."
      onConfirm={confirm}
      onOpenChange={onClose}
      open
      pending={remove.isPending}
      title={`Delete ${secret.name}?`}
    />
  );
};
