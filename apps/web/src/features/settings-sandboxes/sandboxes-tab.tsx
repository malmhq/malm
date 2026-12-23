import { Card, ErrorLine, Section } from '@malmhq/design-system';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useCallback, useState } from 'react';

import { ErrorScreen } from '#/components/error-screen';
import { PageLoading } from '#/components/page-container';
import { ViewOnlyChip } from '#/components/settings/settings-group';
import { KeyDialog } from '#/features/settings-sandboxes/key-dialog';
import { ProviderRow } from '#/features/settings-sandboxes/provider-row';
import { providers } from '#/features/settings-sandboxes/providers';
import type { Provider, ProviderInfo } from '#/features/settings-sandboxes/providers';
import { useChooseSandbox, useSandboxSettings } from '#/features/settings-sandboxes/use-provider';

const routeApi = getRouteApi('/_authenticated/settings/sandboxes');

interface Asking {
  provider: Provider;
  info: ProviderInfo;
  secretName: string;
  title: string;
}

/** Chooses a saved key at once; otherwise, or to replace a rejected one, the dialog asks. */
const useProviderChoice = (saved: string | null | undefined) => {
  const choose = useChooseSandbox();
  const [asking, setAsking] = useState<Asking>();
  const close = useCallback(() => {
    setAsking(undefined);
  }, []);
  const { mutate } = choose;
  const use = useCallback(
    (provider: Provider, info: ProviderInfo) => {
      if (info.secret === null) {
        const title = `Use ${provider.label}`;
        setAsking({ provider, info, secretName: provider.name, title });
      } else {
        mutate({ info, secretName: info.secret });
      }
    },
    [mutate],
  );
  const update = useCallback(
    (provider: Provider, info: ProviderInfo) => {
      const secretName = saved ?? provider.name;
      setAsking({ provider, info, secretName, title: 'Update key' });
    },
    [saved],
  );
  return { choose, asking, close, use, update };
};

export const SandboxesTab = () => {
  const { canManage } = routeApi.useRouteContext();
  const settings = useQuery(useSandboxSettings());
  const saved = settings.data?.selection.secret;
  const { choose, asking, close, use, update } = useProviderChoice(saved);
  if (settings.isPending) {
    return <PageLoading />;
  }
  if (settings.isError) {
    return (
      <Section title="Sandboxes">
        <ErrorScreen error={settings.error} retry={settings.refetch} part="Sandboxes" />
      </Section>
    );
  }
  const { selection, providers: offered, rejected } = settings.data;
  const rejectedProvider = rejected ? selection.provider : undefined;
  return (
    <Section title="Sandboxes" action={canManage ? undefined : <ViewOnlyChip />}>
      <Card variant="list">
        {providers.map((provider) => {
          const info = offered.find(({ name }) => name === provider.name);
          return info === undefined ? null : (
            <ProviderRow
              active={selection.provider === provider.name}
              info={info}
              key={provider.name}
              onUpdate={canManage ? update : undefined}
              onUse={canManage ? use : undefined}
              pending={choose.isPending}
              provider={provider}
              rejected={rejectedProvider === provider.name}
            />
          );
        })}
      </Card>
      {choose.error === null ? null : <ErrorLine>{choose.error.message}</ErrorLine>}
      {asking === undefined ? null : (
        <KeyDialog
          info={asking.info}
          onClose={close}
          provider={asking.provider}
          secretName={asking.secretName}
          title={asking.title}
        />
      )}
    </Section>
  );
};
