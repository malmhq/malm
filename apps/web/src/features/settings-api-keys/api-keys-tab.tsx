import { useMutation } from '@tanstack/react-query';
import { useCallback, useState } from 'react';

import { PageLoading } from '#/components/page-container';
import { ConfirmDialog } from '#/components/settings/settings-dialog';
import { SettingsGroup, ViewOnlyChip } from '#/components/settings/settings-group';
import { useApiKeys } from '#/features/settings-api-keys/api-keys';
import type { ApiKey } from '#/features/settings-api-keys/api-keys';
import { ApiKeysTable, NoApiKeys } from '#/features/settings-api-keys/api-keys-table';
import { CreateKey } from '#/features/settings-api-keys/create-key';
import { errorMessage } from '#/lib/error-message';

const useRevoke = ({ client, organizationId, reload }: ReturnType<typeof useApiKeys>) => {
  const [asking, setAsking] = useState<ApiKey>();
  const [note, setNote] = useState<string>();
  const { mutate, isPending } = useMutation({
    mutationFn: async (keyId: string) => {
      const { error } = await client.DELETE('/v1/orgs/{orgId}/api-keys/{keyId}', {
        params: { path: { orgId: organizationId, keyId } },
      });
      if (error !== undefined) {
        throw new Error(errorMessage(error));
      }
    },
  });
  const clear = useCallback(() => {
    setNote(undefined);
  }, []);
  const close = useCallback((open: boolean) => {
    if (!open) {
      setAsking(undefined);
    }
  }, []);
  const revoke = useCallback(() => {
    if (asking === undefined) {
      return;
    }
    mutate(asking.id, {
      onSuccess: () => {
        setNote(`${asking.name} was revoked.`);
      },
      onError: (error) => {
        setNote(error.message);
      },
      onSettled: () => {
        setAsking(undefined);
        void reload();
      },
    });
  }, [asking, mutate, reload]);
  return { asking, ask: setAsking, note, clear, close, revoke, isPending };
};

/** The api-keys tab of Settings. */
export const ApiKeysTab = () => {
  const keys = useApiKeys();
  const { asking, ask, note, clear, close, revoke, isPending } = useRevoke(keys);
  const { canManage, list } = keys;
  if (list.isPending) {
    return <PageLoading />;
  }
  if (list.isError) {
    return <p className="text-sm text-muted-foreground">{errorMessage(list.error)}</p>;
  }
  return (
    <>
      {note === undefined ? null : (
        <output className="block rounded-xl bg-muted px-4 py-2.5 text-xs text-muted-foreground">
          {note}
        </output>
      )}
      <SettingsGroup
        title="API keys"
        action={canManage ? <CreateKey {...keys} onStart={clear} /> : <ViewOnlyChip />}
      >
        {list.data.items.length === 0 ? (
          <NoApiKeys />
        ) : (
          <ApiKeysTable keys={list.data.items} onRevoke={canManage ? ask : undefined} />
        )}
      </SettingsGroup>
      {asking === undefined ? null : (
        <ConfirmDialog
          open
          onOpenChange={close}
          title={`Revoke ${asking.name}?`}
          description="Calls with this key fail right away. This can't be undone."
          confirmLabel="Revoke"
          onConfirm={revoke}
          pending={isPending}
        />
      )}
    </>
  );
};
