import { Button } from '@malmhq/design-system';
import { ClockIcon, KeyIcon } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { PageLoading } from '#/components/page-container';
import { HeaderChip } from '#/components/page-header';
import { ConfirmDialog } from '#/components/settings/settings-dialog';
import {
  SettingsCard,
  SettingsGroup,
  SettingsItemRow,
  ViewOnlyChip,
} from '#/components/settings/settings-group';
import { ConnectDialog } from '#/features/settings-ai-providers/connect-dialog';
import { openSignInTab } from '#/features/settings-ai-providers/plan-sign-in';
import { providers } from '#/features/settings-ai-providers/providers';
import type { Provider } from '#/features/settings-ai-providers/providers';
import { createFetchApiClient } from '#/lib/api-client';
import type { components } from '#/lib/api-schema.gen';
import { errorMessage } from '#/lib/error-message';

type Secret = components['schemas']['secretMetadata'];

/** The provider's saved credentials, a plan login first: it is the one its row describes. */
const credentialsOf = ({ id, plan }: Provider, secrets: Secret[]) => {
  const active = secrets.filter(({ status }) => status === 'active');
  return [
    ...active.filter(({ use, name }) => use === 'plan' && name === plan?.secret),
    ...active.filter(({ use, name }) => use === 'model' && name === id),
  ];
};

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// The plans a ChatGPT login can name that read well after "ChatGPT"; any other shows none.
const planTypes = new Map(
  ['Free', 'Go', 'Plus', 'Pro', 'Team', 'Business', 'Enterprise', 'Edu'].map((name) => [
    name.toLowerCase(),
    name,
  ]),
);

const planName = (label: string, { plan_type: type }: Secret) => {
  const name = planTypes.get(type ?? '');
  return name === undefined ? label : `${label} ${name}`;
};

const MethodChip = ({ provider, secret }: { provider: Provider; secret: Secret }) =>
  secret.use === 'plan' && provider.plan !== undefined ? (
    <HeaderChip className="bg-background" icon={provider.plan.icon}>
      {planName(provider.plan.label, secret)}
    </HeaderChip>
  ) : (
    <HeaderChip className="bg-background" icon={<KeyIcon aria-hidden />}>
      API key
    </HeaderChip>
  );

const hasPassed = (iso: string) => Date.parse(iso) <= Date.now();

const ExpiryChip = ({ label, date }: { label: string; date: string }) => (
  <HeaderChip className="bg-background" icon={<ClockIcon aria-hidden />}>
    {label} {shortDate(date)}
  </HeaderChip>
);

const ConnectedChip = ({ date }: { date: string }) => (
  <HeaderChip
    className="bg-background"
    icon={
      <span aria-hidden className="flex size-3.5 items-center justify-center">
        <span className="size-2 rounded-full bg-status-success-icon" />
      </span>
    }
  >
    Connected {shortDate(date)}
  </HeaderChip>
);

/** A login past its expiry shows that in place of when it was connected. */
const Chips = ({ provider, secret }: { provider: Provider; secret: Secret }) => {
  const { expires_at: expiresAt } = secret;
  if (expiresAt !== undefined && hasPassed(expiresAt)) {
    return (
      <span className="flex flex-wrap gap-1.5">
        <ExpiryChip label="Login expired" date={expiresAt} />
        <MethodChip provider={provider} secret={secret} />
      </span>
    );
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      <ConnectedChip date={secret.updated_at} />
      <MethodChip provider={provider} secret={secret} />
      {expiresAt === undefined ? null : <ExpiryChip label="Login expires" date={expiresAt} />}
    </span>
  );
};

const RowAction = ({
  connected,
  expired,
  onConnect,
  onReconnect,
  onDisconnect,
}: {
  connected: boolean;
  expired: boolean;
  onConnect: () => void;
  onReconnect: () => void;
  onDisconnect: () => void;
}) => {
  if (!connected) {
    return (
      <Button size="sm" onClick={onConnect}>
        Connect
      </Button>
    );
  }
  return expired ? (
    <Button size="sm" onClick={onReconnect}>
      Reconnect
    </Button>
  ) : (
    <Button variant="surface" size="sm" onClick={onDisconnect}>
      Disconnect
    </Button>
  );
};

const ProviderRow = ({
  provider,
  secrets,
  canManage,
  onConnect,
  onDisconnect,
}: {
  provider: Provider;
  secrets: Secret[];
  canManage: boolean;
  onConnect: (connecting: { provider: Provider; reconnect: boolean }) => void;
  onDisconnect: (provider: Provider) => void;
}) => {
  const [secret] = credentialsOf(provider, secrets);
  const connect = useCallback(() => {
    onConnect({ provider, reconnect: false });
  }, [onConnect, provider]);
  const reconnect = useCallback(() => {
    openSignInTab();
    onConnect({ provider, reconnect: true });
  }, [onConnect, provider]);
  const disconnect = useCallback(() => {
    onDisconnect(provider);
  }, [onDisconnect, provider]);
  // Only a sign-in made here records an expiry, so only such a login is renewed here.
  const expired = secret?.expires_at !== undefined && hasPassed(secret.expires_at);
  return (
    <SettingsItemRow
      title={provider.name}
      description={secret === undefined ? undefined : <Chips provider={provider} secret={secret} />}
      lead={
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background text-foreground">
          {provider.logo}
        </span>
      }
    >
      {canManage ? (
        <RowAction
          connected={secret !== undefined}
          expired={expired}
          onConnect={connect}
          onReconnect={reconnect}
          onDisconnect={disconnect}
        />
      ) : null}
    </SettingsItemRow>
  );
};

/** Disables every credential the provider has, so none is left for a new execution. */
const useDisconnect = (onSettled: () => void) => {
  const { api, apiAddress, organizationId } = useRouteContext({
    from: '/_authenticated/settings',
  });
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (credentials: Secret[]) => {
      const client = createFetchApiClient(apiAddress);
      // Every removal ends before the list is read again, so the row shows what is left.
      const results = await Promise.allSettled(
        credentials.map(async ({ id, revision }) => {
          const { error } = await client.DELETE('/v1/orgs/{orgId}/secrets/{secretId}', {
            params: { path: { orgId: organizationId, secretId: id } },
            body: { expected_revision: revision },
          });
          if (error !== undefined) {
            throw new Error(errorMessage(error));
          }
        }),
      );
      const failed = results.find(({ status }) => status === 'rejected');
      if (failed?.status === 'rejected') {
        throw failed.reason;
      }
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: api.queryOptions('get', '/v1/orgs/{orgId}/secrets', {
          params: { path: { orgId: organizationId } },
        }).queryKey,
      });
      onSettled();
    },
  });
};

/** The confirmation before a disconnect, and the disconnect itself. */
const useDisconnectDialog = (secrets: Secret[] | undefined) => {
  // The provider stays after closing, so the dialog keeps its words while it animates out.
  const [disconnecting, setDisconnecting] = useState<Provider>();
  const [open, setOpen] = useState(false);
  const closeDisconnect = useCallback(() => {
    setOpen(false);
  }, []);
  const { mutate, reset, error, isPending } = useDisconnect(closeDisconnect);
  const handleDisconnect = useCallback(
    (provider: Provider) => {
      reset();
      setDisconnecting(provider);
      setOpen(true);
    },
    [reset],
  );
  const confirm = useCallback(() => {
    if (disconnecting !== undefined) {
      mutate(credentialsOf(disconnecting, secrets ?? []));
    }
  }, [mutate, disconnecting, secrets]);
  const dialog = {
    open,
    onOpenChange: closeDisconnect,
    title: `Disconnect ${disconnecting?.name}?`,
    description: `New executions on ${disconnecting?.name} stop. Running trials finish.`,
    confirmLabel: 'Disconnect',
    onConfirm: confirm,
    pending: isPending,
  };
  return { handleDisconnect, error, dialog };
};

export const AiProvidersTab = () => {
  const { api, organizationId, canManage } = useRouteContext({
    from: '/_authenticated/settings',
  });
  const list = useQuery(
    api.queryOptions('get', '/v1/orgs/{orgId}/secrets', {
      params: { path: { orgId: organizationId } },
    }),
  );
  const [connecting, setConnecting] = useState<{ provider: Provider; reconnect: boolean }>();
  const closeConnect = useCallback(() => {
    setConnecting(undefined);
  }, []);
  const secrets = list.data?.items;
  const disconnect = useDisconnectDialog(secrets);

  if (list.isPending) {
    return <PageLoading />;
  }
  if (secrets === undefined) {
    return <p className="text-sm text-muted-foreground">AI providers could not be loaded.</p>;
  }
  return (
    <SettingsGroup title="AI providers" action={canManage ? undefined : <ViewOnlyChip />}>
      <SettingsCard>
        {providers.map((provider) => (
          <ProviderRow
            key={provider.id}
            provider={provider}
            secrets={secrets}
            canManage={canManage}
            onConnect={setConnecting}
            onDisconnect={disconnect.handleDisconnect}
          />
        ))}
      </SettingsCard>
      {disconnect.error === null ? null : (
        <p className="text-sm text-destructive" role="alert">
          {disconnect.error.message}
        </p>
      )}
      {connecting === undefined ? null : <ConnectDialog {...connecting} onClose={closeConnect} />}
      <ConfirmDialog {...disconnect.dialog} />
    </SettingsGroup>
  );
};
