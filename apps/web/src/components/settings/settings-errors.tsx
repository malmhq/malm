import type { ReactNode } from 'react';

/** In place of a tab, or a part of one, that could not be read. */
export const LoadFailure = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-muted-foreground" role="alert">
    {children}
  </p>
);
