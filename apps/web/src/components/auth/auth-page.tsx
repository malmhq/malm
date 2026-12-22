import { MalmLogo } from '@malmhq/design-system';
import type { ReactNode } from 'react';

/** The centered page with the logo that every signed-out screen sits in. */
export const AuthPage = ({ children }: { children: ReactNode }) => (
  <main className="bg-background flex min-h-screen flex-col items-center gap-6 px-4 pt-28">
    <MalmLogo size={32} />
    {children}
  </main>
);

/**
 * The one card on an AuthPage, as Figma draws it: padding 32, 24 between blocks, white fill
 * (muted in dark). Title and description sit 4 apart, or 6 when `roomy`. `className` only
 * sets the width.
 */
export const AuthCard = ({
  title,
  description,
  icon,
  roomy = false,
  className = 'max-w-100',
  children,
}: {
  title: string;
  description?: string | undefined;
  icon?: ReactNode;
  roomy?: boolean;
  className?: string;
  children: ReactNode;
}) => (
  <div
    className={`dark:bg-muted border-border rounded-container text-card-foreground flex w-full flex-col gap-6 overflow-clip border bg-white p-8 shadow-xs ${className}`}
  >
    <div className={`flex flex-col ${roomy ? 'gap-1.5' : 'gap-1'}`}>
      <div className="flex items-center gap-2">
        {icon}
        <h1 className="text-2xl font-medium">{title}</h1>
      </div>
      {description === undefined ? null : (
        <p className="text-muted-foreground text-sm">{description}</p>
      )}
    </div>
    {children}
  </div>
);
