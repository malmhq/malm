import { ArrowSquareOutIcon, LockKeyIcon } from '@phosphor-icons/react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { useCallback } from 'react';
import type { SubmitEvent } from 'react';

import { HeaderChip } from '#/components/page-header';
import { SettingsField } from '#/components/settings/settings-field';
import type { Provider } from '#/features/settings-ai-providers/providers';
import { createFetchApiClient } from '#/lib/api-client';
import { errorMessage } from '#/lib/error-message';
import { formText } from '#/lib/format';

const KeyChips = ({ provider }: { provider: Provider }) => (
  <div className="flex flex-wrap gap-1.5">
    <HeaderChip icon={<LockKeyIcon aria-hidden />}>Encrypted</HeaderChip>
    <a href={provider.keyPage.href} target="_blank" rel="noreferrer">
      <HeaderChip icon={<ArrowSquareOutIcon aria-hidden />}>
        Get a key at {provider.keyPage.label}
      </HeaderChip>
    </a>
  </div>
);

/** Saves the key as the provider's `model` secret, then reloads the list. */
export const useSaveKey = (provider: Provider, onSaved: () => void) => {
  const { api, apiAddress, organizationId } = useRouteContext({
    from: '/_authenticated/settings',
  });
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (value: string) => {
      const { error } = await createFetchApiClient(apiAddress).POST('/v1/orgs/{orgId}/secrets', {
        params: { path: { orgId: organizationId } },
        body: {
          name: provider.id,
          use: 'model',
          auth: { type: 'static' },
          destinations: [],
          value,
        },
      });
      if (error !== undefined) {
        throw new Error(errorMessage(error));
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: api.queryOptions('get', '/v1/orgs/{orgId}/secrets', {
          params: { path: { orgId: organizationId } },
        }).queryKey,
      });
      onSaved();
    },
  });
};

export const KeyForm = ({
  id,
  provider,
  save,
}: {
  id: string;
  provider: Provider;
  save: ReturnType<typeof useSaveKey>;
}) => {
  const { mutate } = save;
  const submit = useCallback(
    (event: SubmitEvent<HTMLFormElement>) => {
      event.preventDefault();
      mutate(formText(new FormData(event.currentTarget), 'key').trim());
    },
    [mutate],
  );
  return (
    <form id={id} className="flex flex-col gap-4" onSubmit={submit}>
      <SettingsField
        label="API key"
        name="key"
        type="password"
        autoComplete="off"
        required
        error={save.error?.message}
      />
      <KeyChips provider={provider} />
    </form>
  );
};
