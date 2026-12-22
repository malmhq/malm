import { Button } from '@malmhq/design-system';
import { ArrowSquareOutIcon, LockKeyIcon } from '@phosphor-icons/react';
import type { SubmitEvent } from 'react';
import { useCallback, useId } from 'react';

import { HeaderChip } from '#/components/page-header';
import { SettingsDialog } from '#/components/settings/settings-dialog';
import { SettingsField } from '#/components/settings/settings-field';
import type { Provider, ProviderInfo } from '#/features/settings-sandboxes/providers';
import { useChooseSandbox } from '#/features/settings-sandboxes/use-provider';

/** Figma draws one key field; Modal's token has two parts. */
const fieldLabels: Record<string, string> = {
  MODAL_TOKEN_ID: 'Token ID',
  MODAL_TOKEN_SECRET: 'Token secret',
};

const KeyLink = ({ address }: { address: string }) => (
  <a href={address} rel="noreferrer" target="_blank">
    <HeaderChip icon={<ArrowSquareOutIcon aria-hidden />}>
      Get a key at {new URL(address).hostname}
    </HeaderChip>
  </a>
);

const KeyFields = ({ info, error }: { info: ProviderInfo; error: Error | null }) => {
  const [first] = info.credentials;
  return (
    <>
      {info.credentials.map(({ name }) => (
        <SettingsField
          autoComplete="off"
          key={name}
          label={fieldLabels[name] ?? 'API key'}
          name={name}
          required
          type="password"
        />
      ))}
      {error === null ? null : (
        <p className="text-xs text-status-failure" role="alert">
          {error.message}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <HeaderChip icon={<LockKeyIcon aria-hidden />}>Encrypted</HeaderChip>
        {first === undefined ? null : <KeyLink address={first.createAt} />}
      </div>
    </>
  );
};

const DialogTile = ({ provider, title }: { provider: Provider; title: string }) => (
  <span className="flex items-center gap-3">
    <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
      {provider.logo}
    </span>
    {title}
  </span>
);

/** Takes a provider's key, stores it and chooses the provider. */
export const KeyDialog = ({
  provider,
  info,
  secretName,
  title,
  onClose,
}: {
  provider: Provider;
  info: ProviderInfo;
  secretName: string;
  title: string;
  onClose: () => void;
}) => {
  const formId = useId();
  const choose = useChooseSandbox();
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const values = info.credentials.map(({ name }) => {
        const value = form.get(name);
        return typeof value === 'string' ? value.trim() : '';
      });
      choose.mutate({ info, secretName, values }, { onSuccess: onClose });
    },
    [choose, info, secretName, onClose],
  );
  return (
    <SettingsDialog
      open
      onOpenChange={onClose}
      title={<DialogTile provider={provider} title={title} />}
      action={
        <Button disabled={choose.isPending} form={formId} size="sm" type="submit">
          {title}
        </Button>
      }
    >
      <form className="flex flex-col gap-4" id={formId} onSubmit={submit}>
        <KeyFields error={choose.error} info={info} />
      </form>
    </SettingsDialog>
  );
};
