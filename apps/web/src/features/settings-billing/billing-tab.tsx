import {
  ClockIcon,
  CubeIcon,
  EnvelopeSimpleIcon,
  FlaskIcon,
  SparkleIcon,
  UsersIcon,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { LoadFailure } from '#/components/settings/settings-errors';
import { PageLoading } from '#/components/page-container';
import { HeaderChip } from '#/components/page-header';
import { SettingsCard, SettingsGroup, ViewOnlyChip } from '#/components/settings/settings-group';
import { errorMessage } from '#/lib/error-message';

const routeApi = getRouteApi('/_authenticated/settings/billing');

const TrialsThisMonth = () => {
  const { api, organizationId } = routeApi.useRouteContext();
  const usage = useQuery(
    api.queryOptions('get', '/v1/orgs/{orgId}/usage', {
      params: { path: { orgId: organizationId } },
    }),
  );
  if (usage.isError) {
    return <LoadFailure>{errorMessage(usage.error)}</LoadFailure>;
  }
  if (usage.isPending) {
    return <PageLoading />;
  }
  return (
    <SettingsCard>
      <div className="flex flex-col gap-3 bg-muted px-5 py-4 text-sm font-medium text-foreground md:flex-row md:items-center md:gap-6">
        <div className="flex flex-1 items-center gap-3.5">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-background">
            <FlaskIcon aria-hidden className="size-5" />
          </span>
          Trials this month
        </div>
        <span className="self-end md:self-auto">{usage.data.trials_this_month} used</span>
      </div>
    </SettingsCard>
  );
};

/** A plan: its name and state, then what it says and what it includes. */
const PlanCard = ({
  name,
  chip,
  chipIcon,
  children,
  features,
}: {
  name: string;
  chip: string;
  chipIcon?: ReactNode;
  children: ReactNode;
  features: readonly { icon: ReactNode; label: string }[];
}) => (
  <div className="flex flex-col gap-4 rounded-xl bg-muted p-6 text-sm text-foreground">
    <div className="flex items-center gap-2">
      <h3 className="font-medium">{name}</h3>
      <HeaderChip
        className={chipIcon === undefined ? 'bg-background pl-2' : 'bg-background'}
        icon={chipIcon}
      >
        {chip}
      </HeaderChip>
    </div>
    {children}
    <ul className="flex flex-col gap-2.5">
      {features.map(({ icon, label }) => (
        <li className="flex items-center gap-2.5 [&>svg]:size-4 [&>svg]:shrink-0" key={label}>
          {icon}
          {label}
        </li>
      ))}
    </ul>
  </div>
);

const freeFeatures = [
  { icon: <FlaskIcon aria-hidden />, label: 'Unlimited trials' },
  { icon: <CubeIcon aria-hidden />, label: 'All AI providers and sandboxes' },
  { icon: <UsersIcon aria-hidden />, label: 'Unlimited members' },
];

const growthFeatures = [
  { icon: <SparkleIcon aria-hidden />, label: 'Priority runs' },
  { icon: <EnvelopeSimpleIcon aria-hidden />, label: 'Email support, same day' },
];

/** The billing tab of Settings, on Cloud only: this month's trials and the plans. */
export const BillingTab = () => {
  const { canManage } = routeApi.useRouteContext();
  return (
    <>
      <SettingsGroup title="Usage" action={canManage ? null : <ViewOnlyChip />}>
        <TrialsThisMonth />
      </SettingsGroup>
      <SettingsGroup title="Plans">
        <div className="grid gap-3 md:grid-cols-2">
          <PlanCard chip="Current plan" features={freeFeatures} name="Free beta">
            <p className="text-code leading-price font-medium text-foreground-strong">Free</p>
          </PlanCard>
          <PlanCard
            chip="Coming soon"
            chipIcon={<ClockIcon aria-hidden />}
            features={growthFeatures}
            name="Growth"
          >
            <p className="text-xs text-muted-foreground">For teams that run evals every day.</p>
          </PlanCard>
        </div>
      </SettingsGroup>
    </>
  );
};
