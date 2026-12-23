import { DesignSystemProvider } from '@malmhq/design-system';
import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';
import type { ReactNode } from 'react';

import { RouteError } from '#/components/error-screen';
import type { createApiClient } from '#/lib/api-client';
import type { createAuthClient } from '#/lib/auth-client';

// next-themes renders a pre-hydration script that this client-only app never runs; the data block
// type keeps React 19 from warning about it.
const themeScriptProps = { type: 'application/json' };

const Theme = ({ children }: { children: ReactNode }) => (
  <DesignSystemProvider
    attribute="class"
    defaultTheme="system"
    enableSystem
    scriptProps={themeScriptProps}
  >
    {children}
  </DesignSystemProvider>
);

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
  apiAddress: string;
  api: ReturnType<typeof createApiClient>;
  authClient: ReturnType<typeof createAuthClient>;
}>()({
  component: () => (
    <Theme>
      <Outlet />
    </Theme>
  ),
  errorComponent: (props) => (
    <Theme>
      <RouteError {...props} />
    </Theme>
  ),
});
