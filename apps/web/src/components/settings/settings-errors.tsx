import { cn } from '@malmhq/design-system';
import type { ComponentProps, ReactNode } from 'react';

/** What went wrong with a field or an action (Figma: 12/16 status-failure). */
export const ErrorLine = ({ className, ...props }: ComponentProps<'p'>) => (
  <p {...props} className={cn('text-xs text-status-failure', className)} role="alert" />
);

/** In place of a tab, or a part of one, that could not be read. */
export const LoadFailure = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground" role="alert">
    {children}
  </p>
);
