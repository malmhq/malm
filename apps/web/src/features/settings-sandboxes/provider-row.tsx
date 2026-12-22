import { Button } from '@malmhq/design-system';
import { ArrowsClockwiseIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { useCallback } from 'react';

import { HeaderChip } from '#/components/page-header';
import { OnCardFill, SettingsItemRow } from '#/components/settings/settings-group';
import type { Provider, ProviderInfo } from '#/features/settings-sandboxes/providers';

const ActiveDot = () => (
  <svg aria-hidden className="text-status-success-icon" viewBox="0 0 14 14">
    <circle cx="7" cy="7" fill="currentColor" r="4" />
  </svg>
);

/** The chosen provider's chips; a rejected key is named before "Active". */
const ActiveChips = ({ rejected }: { rejected: boolean }) => (
  <span className="flex flex-wrap items-center gap-1.5">
    {rejected ? (
      <HeaderChip className="bg-background" icon={<WarningCircleIcon aria-hidden />}>
        Key rejected
      </HeaderChip>
    ) : null}
    <HeaderChip className="bg-background" icon={<ActiveDot />}>
      Active
    </HeaderChip>
  </span>
);

const RowAction = ({
  active,
  rejected,
  pending,
  onUse,
  onUpdate,
}: {
  active: boolean;
  rejected: boolean;
  pending: boolean;
  onUse: (() => void) | undefined;
  onUpdate: (() => void) | undefined;
}) => {
  if (rejected && onUpdate !== undefined) {
    return (
      <Button className="shrink-0" onClick={onUpdate} size="sm">
        <ArrowsClockwiseIcon aria-hidden />
        Update key
      </Button>
    );
  }
  return active || onUse === undefined ? null : (
    <OnCardFill>
      <Button disabled={pending} onClick={onUse} size="sm" variant="ghost">
        Use
      </Button>
    </OnCardFill>
  );
};

export const ProviderRow = ({
  provider,
  info,
  active,
  rejected,
  pending,
  onUse,
  onUpdate,
}: {
  provider: Provider;
  info: ProviderInfo;
  active: boolean;
  rejected: boolean;
  pending: boolean;
  onUse: ((provider: Provider, info: ProviderInfo) => void) | undefined;
  onUpdate: ((provider: Provider, info: ProviderInfo) => void) | undefined;
}) => {
  const use = useCallback(() => {
    onUse?.(provider, info);
  }, [onUse, provider, info]);
  const update = useCallback(() => {
    onUpdate?.(provider, info);
  }, [onUpdate, provider, info]);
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
          {active ? <ActiveChips rejected={rejected} /> : null}
        </span>
      }
    >
      <RowAction
        active={active}
        onUpdate={onUpdate === undefined ? undefined : update}
        onUse={onUse === undefined ? undefined : use}
        pending={pending}
        rejected={rejected}
      />
    </SettingsItemRow>
  );
};
