import { Badge, LinkButton } from '@malmhq/design-system';
import { ArrowLeftIcon } from '@phosphor-icons/react';
import { Link } from '@tanstack/react-router';
import type { LinkProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';

export const HeaderChip = ({ icon, children }: { icon?: ReactNode; children: ReactNode }) => (
  <Badge variant="secondary">
    {icon}
    {children}
  </Badge>
);

/** Back link, optional status mark, title and a row of chips (children). */
export const PageHeader = ({
  backTo,
  backParams,
  backLabel,
  status,
  title,
  children,
}: {
  backTo: NonNullable<LinkProps['to']>;
  backParams?: Record<string, string>;
  backLabel: string;
  status?: ReactNode;
  title: string;
  children?: ReactNode;
}) => (
  <header className="flex flex-col gap-2">
    <div>
      <LinkButton asChild size="sm" variant="ghost">
        <Link to={backTo} {...(backParams ? { params: backParams } : {})}>
          <ArrowLeftIcon />
          {backLabel}
        </Link>
      </LinkButton>
    </div>
    <div className="flex flex-wrap items-center gap-x-2">
      {status}
      <h1 className="text-foreground text-2xl font-medium">{title}</h1>
    </div>
    <div className="flex flex-wrap items-center gap-2">{children}</div>
  </header>
);
