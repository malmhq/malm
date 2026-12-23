import { Skeleton, cn } from '@malmhq/design-system';
import type { ReactNode } from 'react';

/** The padding and width every signed-in screen shares. */
export const PageContainer = ({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) => (
  <div
    className={cn(
      'mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 pt-2 pb-6 md:px-8 md:pt-8 md:pb-12',
      className,
    )}
  >
    {children}
  </div>
);

/** The loading state every signed-in screen shares. */
export const PageLoading = () => <Skeleton aria-label="Loading" className="h-48 w-full" />;
