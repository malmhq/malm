import { buttonVariants, cn } from '@malmhq/design-system';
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

// The side tabs are one scrolling row on mobile, where the selected one can start off screen.
// The web font can arrive after the first scroll and widen the tabs, so scroll again once it has.
const showTab = (tab: HTMLAnchorElement | null) => {
  const scroll = () => {
    tab?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  // Scrolling lays the row out, which is what starts the font load that `ready` then waits for.
  scroll();
  void document.fonts.ready.then(scroll);
};

/** Tabs whose triggers are router links, drawn as Figma does: a secondary button for the selected tab, a ghost button for the others. The tab whose route the URL is on or under is selected. With `side`, a column on desktop and a sideways-scrolling row on mobile, in regular weight. */
export const RouteTabs = ({
  tabs,
  side = false,
}: {
  tabs: readonly RouteTab[];
  side?: boolean;
}) => {
  const matchRoute = useMatchRoute();
  const active = tabs.find(
    ({ to, params = noParams, exact }) =>
      matchRoute({ to, params, fuzzy: exact !== true }) !== false,
  );
  return (
    <div
      className={cn(
        'flex items-start gap-1',
        side && 'overflow-x-auto md:w-50 md:shrink-0 md:flex-col md:items-stretch md:gap-0.5',
      )}
      role="tablist"
    >
      {tabs.map(({ to, params = noParams, label, icon }) => {
        const selected = label === active?.label;
        return (
          <Link
            aria-selected={selected}
            className={cn(
              buttonVariants({
                variant: selected ? 'secondary' : 'ghost',
                size: side ? 'nav' : 'sm',
              }),
              side && 'justify-start',
            )}
            key={label}
            params={params}
            ref={side && selected ? showTab : null}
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
