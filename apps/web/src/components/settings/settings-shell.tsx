import { Button } from '@malmhq/design-system';
import {
  CopyIcon,
  CreditCardIcon,
  CubeIcon,
  GearSixIcon,
  KeyIcon,
  LockKeyIcon,
  SparkleIcon,
  UsersIcon,
} from '@phosphor-icons/react';
import { useCallback } from 'react';
import type { ReactNode } from 'react';

import { PageContainer } from '#/components/page-container';
import { RouteTabs } from '#/components/route-tabs';
import { OrganizationLogo } from '#/components/settings/organization-logo';

const tabs = [
  { to: '/settings', exact: true, label: 'General', icon: <GearSixIcon aria-hidden /> },
  { to: '/settings/ai-providers', label: 'AI providers', icon: <SparkleIcon aria-hidden /> },
  { to: '/settings/secrets', label: 'Secrets', icon: <LockKeyIcon aria-hidden /> },
  { to: '/settings/api-keys', label: 'API keys', icon: <KeyIcon aria-hidden /> },
  { to: '/settings/sandboxes', label: 'Sandboxes', icon: <CubeIcon aria-hidden /> },
  { to: '/settings/members', label: 'Members', icon: <UsersIcon aria-hidden /> },
  { to: '/settings/billing', label: 'Billing', icon: <CreditCardIcon aria-hidden /> },
] as const;

// Billing is the last tab, and only Cloud has it.
const tabsWithoutBilling = tabs.slice(0, -1);

/** The organization's logo, name and id over every tab, then the tabs beside the tab's content. */
export const SettingsShell = ({
  organizationId,
  organizationName,
  logoUrl,
  billingTab,
  children,
}: {
  organizationId: string;
  organizationName: string;
  logoUrl: string | undefined;
  billingTab: boolean;
  children: ReactNode;
}) => {
  const copy = useCallback(() => {
    void navigator.clipboard.writeText(organizationId);
  }, [organizationId]);
  return (
    <PageContainer className="gap-5 pt-4 pb-8 md:gap-6">
      <header className="flex items-center gap-4">
        <span className="flex size-12 shrink-0 items-center justify-center rounded-inset bg-muted">
          <OrganizationLogo url={logoUrl} />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="truncate text-xl font-medium text-foreground-strong">
            {organizationName}
          </h1>
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <span className="truncate font-mono text-xs">{organizationId}</span>
            <Button
              variant="ghost"
              size="icon-xs"
              className="size-3.5"
              aria-label="Copy organization ID"
              onClick={copy}
            >
              <CopyIcon className="size-3.5" />
            </Button>
          </div>
        </div>
      </header>
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-8">
        <RouteTabs tabs={billingTab ? tabs : tabsWithoutBilling} side />
        <div className="flex min-w-0 flex-1 flex-col gap-6">{children}</div>
      </div>
    </PageContainer>
  );
};
