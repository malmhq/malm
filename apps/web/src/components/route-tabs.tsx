import { buttonVariants } from '@malmhq/design-system';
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

/** Tabs whose triggers are router links, drawn as Figma does: a secondary button for the selected tab, a ghost button for the others. The tab whose route the URL is on or under is selected. */
export const RouteTabs = ({ tabs }: { tabs: readonly RouteTab[] }) => {
  const matchRoute = useMatchRoute();
  const active = tabs.find(
    ({ to, params = noParams, exact }) =>
      matchRoute({ to, params, fuzzy: exact !== true }) !== false,
  );
  return (
    <div className="flex items-start gap-1" role="tablist">
      {tabs.map(({ to, params = noParams, label, icon }) => {
        const selected = label === active?.label;
        return (
          <Link
            aria-selected={selected}
            className={buttonVariants({
              variant: selected ? 'secondary' : 'ghost',
              size: 'sm',
            })}
            key={label}
            params={params}
            role="tab"
            to={to}
          >
            {icon}
            {label}
          </Link>
        );
      })}
    </div>
  );
};
