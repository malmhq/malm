import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { MutationCacheNotifyEvent, QueryCacheNotifyEvent } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { RouteError } from '#/components/error-screen';
import { PageLoading } from '#/components/page-container';
import { forgetSessionContext, hasSessionContext } from '#/lib/active-organization';
import { createApiClient } from '#/lib/api-client';
import { shouldRetry, logError } from '#/lib/error-message';
import { createAuthClient } from '#/lib/auth-client';
import { routeTree } from '#/routeTree.gen';
import '#/styles/app.css';

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: shouldRetry } },
  // The server's text, code and request id go to the console and never on screen.
  queryCache: new QueryCache({ onError: logError }),
  mutationCache: new MutationCache({ onError: logError }),
});
// Set when the app is built for its own address; a self-hosted app calls the server it came from.
const apiAddress = import.meta.env.VITE_API_ADDRESS ?? window.location.origin;
const authClient = createAuthClient(apiAddress);
const router = createRouter({
  routeTree,
  context: {
    queryClient,
    apiAddress,
    api: createApiClient(apiAddress),
    authClient,
  },
  defaultErrorComponent: RouteError,
  defaultPendingComponent: PageLoading,
  defaultPreload: 'intent',
});

// A call can fail because the session ended: ask, and leave only on a clear "signed out".
const leaveIfSignedOut = async () => {
  if (!hasSessionContext(queryClient)) {
    return;
  }
  const { data, error } = await authClient.getSession();
  if (data === null && error === null) {
    forgetSessionContext(queryClient);
    await router.invalidate();
  }
};
const onCall = (event: QueryCacheNotifyEvent | MutationCacheNotifyEvent) => {
  if (event.type === 'updated' && event.action.type === 'error') {
    void leaveIfSignedOut();
  }
};
queryClient.getQueryCache().subscribe(onCall);
queryClient.getMutationCache().subscribe(onCall);

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const root = document.querySelector('#root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
