import { LockKeyIcon } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

import { HeaderChip } from '#/components/page-header';

/** The mark a member sees where an admin has a group's action. */
export const ViewOnlyChip = () => (
  <HeaderChip icon={<LockKeyIcon aria-hidden />}>View only</HeaderChip>
);

/** A titled block of a tab: an optional action or chip beside the title, then usually a card. */
export const SettingsGroup = ({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) => (
  <section className="flex flex-col gap-3">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h2 className="flex-1 text-sm font-medium text-foreground">{title}</h2>
      {action}
    </div>
    {children}
  </section>
);

/** Rows with the page showing through the 1px between them. */
export const SettingsCard = ({ children }: { children: ReactNode }) => (
  <div className="flex flex-col gap-px overflow-hidden rounded-xl bg-background">{children}</div>
);

/** A labelled control: side by side in halves on desktop, stacked on mobile. */
export const SettingsFieldRow = ({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) => (
  <div className="flex flex-col gap-3 bg-muted px-5 py-4 md:flex-row md:items-center md:gap-6">
    <label className="text-sm font-medium text-foreground md:flex-1" htmlFor={htmlFor}>
      {label}
    </label>
    <div className="min-w-0 md:flex-1">{children}</div>
  </div>
);

/** A thing and what you can do with it: tile or avatar, name, optional second line, action. */
export const SettingsItemRow = ({
  lead,
  title,
  description,
  children,
}: {
  lead?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
}) => (
  <div className="flex items-center gap-3 bg-muted px-5 py-4 md:gap-6">
    <div className="flex min-w-0 flex-1 items-center gap-3.5">
      {lead}
      <div className="flex min-w-0 flex-col gap-1.5">
        <span className="truncate text-sm font-medium text-foreground">{title}</span>
        {description === undefined ? null : (
          <span className="truncate text-xs text-muted-foreground">{description}</span>
        )}
      </div>
    </div>
    {children}
  </div>
);

/** Fills a button that sits on a card with the page colour: the design system has no such button. */
export const OnCardFill = ({ children }: { children: ReactNode }) => (
  <span className="rounded-control shrink-0 bg-background">{children}</span>
);
