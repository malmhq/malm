import { LinkButton } from '@malmhq/design-system';
import { CaretLeft } from '@phosphor-icons/react';
import type { ReactNode } from 'react';

export const HeaderChip = ({ icon, children }: { icon?: ReactNode; children: ReactNode }) => (
  <span className="bg-secondary text-secondary-foreground inline-flex items-center gap-1 rounded-full py-0.5 pr-2 pl-1.5 text-xs font-medium">
    {icon}
    {children}
  </span>
);

/** Back link, optional status mark, title and a row of chips (children). */
export const PageHeader = ({
  backHref,
  backLabel,
  status,
  title,
  children,
}: {
  backHref: string;
  backLabel: string;
  status?: ReactNode;
  title: string;
  children?: ReactNode;
}) => (
  <header className="flex flex-col gap-2">
    <div>
      <LinkButton href={backHref} size="sm" variant="ghost">
        <CaretLeft />
        {backLabel}
      </LinkButton>
    </div>
    <div className="flex items-center gap-2">
      {status}
      <h1 className="text-foreground text-2xl font-medium">{title}</h1>
    </div>
    <div className="flex flex-wrap items-center gap-2">{children}</div>
  </header>
);
