import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  ErrorLine,
  ItemRow,
  Section,
} from '@malmhq/design-system';
import { ClockIcon, KeyIcon } from '@phosphor-icons/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { ErrorScreen } from '#/components/error-screen';
import { PageLoading } from '#/components/page-container';
import { ViewOnlyChip } from '#/components/settings/settings-group';
import { ConnectDialog } from '#/features/settings-ai-providers/connect-dialog';
import { closeSignInTab, openSignInTab } from '#/features/settings-ai-providers/plan-sign-in';
import { offered } from '#/features/settings-ai-providers/providers';
import { useConnecting } from '#/features/settings-ai-providers/use-connecting';
import type { Provider } from '#/features/settings-ai-providers/providers';
import { aiProvidersQuery, createFetchApiClient } from '#/lib/api-client';
import type { components } from '#/lib/api-schema.gen';
import { errorMessage } from '#/lib/error-message';

type State = components['schemas']['aiProvider'];
type Connection = Extract<State, { method: string }>;

const shortDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

// The plans a ChatGPT login can name that read well after "ChatGPT"; any other shows none.
const planTypes = new Map(
  ['Free', 'Go', 'Plus', 'Pro', 'Team', 'Business', 'Enterprise', 'Edu'].map((name) => [
    name.toLowerCase(),
    name,
  ]),
);

const planName = (label: string, type: string | undefined) => {
  const name = planTypes.get(type ?? '');
  return name === undefined ? label : `${label} ${name}`;
};

const MethodChip = ({ provider, connection }: { provider: Provider; connection: Connection }) =>
  connection.method === 'plan' && provider.plan !== undefined ? (
    <Badge variant="chip-background">
      {provider.plan.icon}
      {planName(provider.plan.label, connection.plan_type)}
    </Badge>
  ) : (
    <Badge variant="chip-background">
      <KeyIcon aria-hidden />
      API key
    </Badge>
  );

const ExpiryChip = ({ label, date }: { label: string; date: string }) => (
  <Badge variant="chip-background">
    <ClockIcon aria-hidden />
    {label} {shortDate(date)}
  </Badge>
);

const ConnectedChip = ({ date }: { date: string }) => (
  <Badge variant="chip-background">
    <span aria-hidden className="flex size-3.5 items-center justify-center">
      <span className="size-2 rounded-full bg-status-success-icon" />
    </span>
    Connected {shortDate(date)}
  </Badge>
);

/** A login past its expiry shows that in place of when it was connected. */
const Chips = ({ provider, connection }: { provider: Provider; connection: Connection }) => {
  const { state, expires_at: expiresAt, sign_in_required_since: refusedAt } = connection;
  const expiredAt = refusedAt ?? expiresAt;
  if (state === 'expired' && expiredAt !== undefined) {
    return (
      <span className="flex flex-wrap gap-1.5">
        <ExpiryChip label="Login expired" date={expiredAt} />
        <MethodChip provider={provider} connection={connection} />
      </span>
    );
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      <ConnectedChip date={connection.connected_at} />
      <MethodChip provider={provider} connection={connection} />
      {expiresAt === undefined ? null : <ExpiryChip label="Login expires" date={expiresAt} />}
    </span>
  );
};

const RowAction = ({
  state,
  onConnect,
  onReconnect,
  onDisconnect,
}: {
  state: State['state'];
  onConnect: () => void;
  onReconnect: () => void;
  onDisconnect: () => void;
}) => {
  if (state === 'disconnected') {
    return (
      <Button size="sm" onClick={onConnect}>
        Connect
      </Button>
    );
  }
  return state === 'expired' ? (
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
  states,
  canManage,
  onConnect,
  onDisconnect,
}: {
  provider: Provider;
  states: State[];
  canManage: boolean;
  onConnect: (connecting: { provider: Provider; reconnect: boolean }) => void;
  onDisconnect: (provider: Provider) => void;
}) => {
  const state = states.find(({ id }) => id === provider.id);
  const connect = useCallback(() => {
    onConnect({ provider, reconnect: false });
  }, [onConnect, provider]);
  const reconnect = useCallback(() => {
    // With no sign-in on offer, reconnecting opens the key form and needs no tab.
    (provider.signIn === undefined ? closeSignInTab : openSignInTab)();
    onConnect({ provider, reconnect: true });
  }, [onConnect, provider]);
  const disconnect = useCallback(() => {
    onDisconnect(provider);
  }, [onDisconnect, provider]);
  return (
    <ItemRow
      title={provider.name}
      description={
        state === undefined || state.state === 'disconnected' ? undefined : (
          <Chips provider={provider} connection={state} />
        )
      }
      lead={
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background text-foreground">
          {provider.logo}
        </span>
      }
    >
      {canManage ? (
        <RowAction
          state={state?.state ?? 'disconnected'}
          onConnect={connect}
          onReconnect={reconnect}
          onDisconnect={disconnect}
        />
      ) : null}
    </ItemRow>
  );
};

/** The server removes everything the provider has saved, or nothing. */
const useDisconnect = (onSettled: () => void) => {
  const { api, apiAddress, organizationId } = useRouteContext({
    from: '/_authenticated/settings',
  });
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id }: Provider) => {
      const { error, response } = await createFetchApiClient(apiAddress).DELETE(
        '/v1/orgs/{orgId}/ai-providers/{providerId}',
        { params: { path: { orgId: organizationId, providerId: id } } },
      );
      if (!response.ok) {
        throw new Error(errorMessage(error ?? {}));
      }
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({
        queryKey: aiProvidersQuery(api, organizationId).queryKey,
      });
      onSettled();
    },
  });
};

/** The confirmation before a disconnect, and the disconnect itself. */
const useDisconnectDialog = () => {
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
      mutate(disconnecting);
    }
  }, [mutate, disconnecting]);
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

type Listed = NonNullable<ReturnType<typeof useList>['data']>;

const useList = () => {
  const { api, organizationId } = useRouteContext({ from: '/_authenticated/settings' });
  return useQuery(aiProvidersQuery(api, organizationId));
};

const ProviderList = ({ data, canManage }: { data: Listed; canManage: boolean }) => {
  const { connecting, setConnecting, closeConnect } = useConnecting(data, canManage);
  const disconnect = useDisconnectDialog();
  return (
    <Section title="AI providers" action={canManage ? undefined : <ViewOnlyChip />}>
      <Card variant="list">
        {offered(data.claude_sign_in).map((provider) => (
          <ProviderRow
            key={provider.id}
            provider={provider}
            states={data.items}
            canManage={canManage}
            onConnect={setConnecting}
            onDisconnect={disconnect.handleDisconnect}
          />
        ))}
      </Card>
      {disconnect.error === null ? null : <ErrorLine>{disconnect.error.message}</ErrorLine>}
      {connecting === undefined ? null : <ConnectDialog {...connecting} onClose={closeConnect} />}
      <ConfirmDialog {...disconnect.dialog} />
    </Section>
  );
};

/**
 * Without the Claude browser sign-in this page cannot renew a Claude plan login (only the CLI
 * can), so a refused one is shown as saved.
 */
const shown = (data: Listed): Listed =>
  data.claude_sign_in
    ? data
    : {
        ...data,
        items: data.items.map((item) =>
          item.id === 'anthropic' && 'sign_in_required_since' in item
            ? { ...item, state: 'connected' as const }
            : item,
        ),
      };

export const AiProvidersTab = () => {
  const { canManage } = useRouteContext({ from: '/_authenticated/settings' });
  const list = useList();

  if (list.isPending) {
    return <PageLoading />;
  }
  if (list.data === undefined) {
    return (
      <Section title="AI providers">
        <ErrorScreen error={list.error} retry={list.refetch} part="AI providers" />
      </Section>
    );
  }
  return <ProviderList data={shown(list.data)} canManage={canManage} />;
};
