import { Tabs, TabsList, TabsTrigger } from '@malmhq/design-system';
import type { LinkProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Link, useMatchRoute } from '@tanstack/react-router';

interface RouteTab {
  to: NonNullable<LinkProps['to']>;
  params?: Record<string, string>;
  /** Select the tab only on its own path, not under it: for a layout's index tab. */
  exact?: boolean;
  label: string;
  icon?: ReactNode;
}

const noParams = {};

/** Tabs whose triggers are router links. The tab whose route the URL is on or under is selected. */
export const RouteTabs = ({ tabs }: { tabs: readonly RouteTab[] }) => {
  const matchRoute = useMatchRoute();
  const active = tabs.find(
    ({ to, params = noParams, exact }) =>
      matchRoute({ to, params, fuzzy: exact !== true }) !== false,
  );
  return (
    <Tabs value={active?.label ?? null}>
      <TabsList>
        {tabs.map(({ to, params = noParams, label, icon }) => (
          <TabsTrigger key={label} value={label} render={<Link params={params} to={to} />}>
            {icon}
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
};
