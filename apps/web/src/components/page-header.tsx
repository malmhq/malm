import { cn } from '@malmhq/design-system';
import { CaretLeftIcon } from '@phosphor-icons/react';
import { Link } from '@tanstack/react-router';
import type { LinkProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';

export const HeaderChip = ({
  icon,
  children,
  className,
}: {
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) => (
  <span
    className={cn(
      'flex items-center gap-1 rounded-full bg-secondary py-0.5 pr-2 pl-1.5 text-xs font-medium text-secondary-foreground [&>svg]:size-3.5',
      className,
    )}
  >
    {icon}
    {children}
  </span>
);

/** Back link, optional status mark, title with an optional badge, and a row of chips (children). */
export const PageHeader = ({
  backTo,
  backParams,
  backLabel,
  status,
  title,
  badge,
  action,
  children,
}: {
  backTo: NonNullable<LinkProps['to']>;
  backParams?: Record<string, string>;
  backLabel: string;
  status?: ReactNode;
  title: string;
  badge?: ReactNode;
  /** Sits at the right end of the title row, level with the title. */
  action?: ReactNode;
  children?: ReactNode;
}) => (
  <header className="flex flex-col gap-2">
    <div>
      <Link
        className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground md:h-8 md:gap-1.5 md:rounded-md md:px-2.5 md:font-semibold md:tracking-tight md:text-foreground md:hover:bg-muted"
        to={backTo}
        {...(backParams ? { params: backParams } : {})}
      >
        <CaretLeftIcon className="size-5 md:size-4" />
        {backLabel}
      </Link>
    </div>
    <div className="flex flex-wrap items-center gap-x-2">
      {status}
      <h1 className="text-2xl font-medium text-foreground">{title}</h1>
      {badge}
      {action === undefined ? null : <div className="ml-auto">{action}</div>}
    </div>
    <div className="flex flex-wrap items-center gap-2">{children}</div>
  </header>
);
