import { Skeleton } from '@malmhq/design-system';
import type { ReactNode } from 'react';

/** The padding and width every signed-in screen shares. */
export const PageContainer = ({ children }: { children: ReactNode }) => (
  <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 max-md:px-4 max-md:pt-2 max-md:pb-6 md:px-8 md:pt-8 md:pb-12">
    {children}
  </div>
);

/** The loading state every signed-in screen shares. */
export const PageLoading = () => <Skeleton aria-label="Loading" className="h-48 w-full" />;
