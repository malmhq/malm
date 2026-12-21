import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { loadApiAddress } from '#/lib/api-address';
import { createApiClient } from '#/lib/api-client';
import { createAuthClient } from '#/lib/auth-client';
import { routeTree } from '#/routeTree.gen';
import '#/styles/app.css';

const queryClient = new QueryClient();
const apiAddress = await loadApiAddress();
const router = createRouter({
  routeTree,
  context: {
    queryClient,
    apiAddress,
    api: createApiClient(apiAddress),
    authClient: createAuthClient(apiAddress),
  },
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

const root = document.getElementById('root');
if (root !== null) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
}
