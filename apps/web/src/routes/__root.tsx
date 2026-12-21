import type { QueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Outlet } from '@tanstack/react-router';

import type { createApiClient } from '#/lib/api-client';
import type { createAuthClient } from '#/lib/auth-client';

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
  apiAddress: string;
  api: ReturnType<typeof createApiClient>;
  authClient: ReturnType<typeof createAuthClient>;
}>()({
  component: Outlet,
});
