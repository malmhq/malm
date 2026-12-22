import { Button } from '@malmhq/design-system';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { PageLoading } from '#/components/page-container';
import { HeaderChip } from '#/components/page-header';
import {
  OnCardFill,
  SettingsCard,
  SettingsGroup,
  SettingsItemRow,
  ViewOnlyChip,
} from '#/components/settings/settings-group';
import { KeyDialog } from '#/features/settings-sandboxes/key-dialog';
import { providers } from '#/features/settings-sandboxes/providers';
import type { Provider, ProviderInfo } from '#/features/settings-sandboxes/providers';
import { useChooseSandbox, useSandboxSettings } from '#/features/settings-sandboxes/use-provider';

const routeApi = getRouteApi('/_authenticated/settings/sandboxes');

const ActiveDot = () => (
  <svg aria-hidden className="text-status-success-icon" viewBox="0 0 14 14">
    <circle cx="7" cy="7" fill="currentColor" r="4" />
  </svg>
);

const ProviderRow = ({
  provider,
  info,
  active,
  pending,
  onUse,
}: {
  provider: Provider;
  info: ProviderInfo;
  active: boolean;
  pending: boolean;
  onUse: ((provider: Provider, info: ProviderInfo) => void) | undefined;
}) => {
  const use = useCallback(() => {
    onUse?.(provider, info);
  }, [onUse, provider, info]);
  return (
    <SettingsItemRow
      lead={
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background">
          {provider.logo}
        </span>
      }
      title={
        <span className="flex flex-col items-start gap-1.5 md:flex-row md:items-center md:gap-2">
          {provider.label}
          {active ? (
            <HeaderChip className="bg-background" icon={<ActiveDot />}>
              Active
            </HeaderChip>
          ) : null}
        </span>
      }
    >
      {active || onUse === undefined ? null : (
        <OnCardFill>
          <Button disabled={pending} onClick={use} size="sm" variant="ghost">
            Use
          </Button>
        </OnCardFill>
      )}
    </SettingsItemRow>
  );
};

/** Chooses a saved key at once; otherwise the dialog asks for one. */
const useProviderChoice = () => {
  const choose = useChooseSandbox();
  const [asking, setAsking] = useState<{ provider: Provider; info: ProviderInfo }>();
  const close = useCallback(() => {
    setAsking(undefined);
  }, []);
  const { mutate } = choose;
  const use = useCallback(
    (provider: Provider, info: ProviderInfo) => {
      if (info.secret === null) {
        setAsking({ provider, info });
      } else {
        mutate({ info, secretName: info.secret });
      }
    },
    [mutate],
  );
  return { choose, asking, close, use };
};

export const SandboxesTab = () => {
  const { canManage } = routeApi.useRouteContext();
  const settings = useQuery(useSandboxSettings());
  const { choose, asking, close, use } = useProviderChoice();
  if (settings.isPending) {
    return <PageLoading />;
  }
  if (settings.isError) {
    return <p className="text-sm text-muted-foreground">Sandboxes could not be loaded.</p>;
  }
  const { selection, providers: offered } = settings.data;
  return (
    <SettingsGroup title="Sandboxes" action={canManage ? undefined : <ViewOnlyChip />}>
      <SettingsCard>
        {providers.map((provider) => {
          const info = offered.find(({ name }) => name === provider.name);
          return info === undefined ? null : (
            <ProviderRow
              active={selection.provider === provider.name}
              info={info}
              key={provider.name}
              onUse={canManage ? use : undefined}
              pending={choose.isPending}
              provider={provider}
            />
          );
        })}
      </SettingsCard>
      {choose.error === null ? null : (
        <p className="text-xs text-status-failure" role="alert">
          {choose.error.message}
        </p>
      )}
      {asking === undefined ? null : (
        <KeyDialog
          info={asking.info}
          onClose={close}
          provider={asking.provider}
          secretName={asking.provider.name}
          title={`Use ${asking.provider.label}`}
        />
      )}
    </SettingsGroup>
  );
};
