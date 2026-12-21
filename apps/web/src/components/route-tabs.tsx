import { Tabs, TabsList, TabsTrigger } from '@malmhq/design-system';
import type { LinkProps } from '@tanstack/react-router';
import { Link, useRouterState } from '@tanstack/react-router';

interface RouteTab {
  to: NonNullable<LinkProps['to']>;
  label: string;
}

/** Tabs whose triggers are router links. The tab whose path the URL is under is selected. */
export const RouteTabs = ({ tabs }: { tabs: readonly RouteTab[] }) => {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const active = tabs.find(({ to }) => pathname.startsWith(String(to)));
  return (
    <Tabs value={active?.label ?? null}>
      <TabsList>
        {tabs.map(({ to, label }) => (
          <TabsTrigger key={label} value={label} render={<Link to={to} />}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
};
