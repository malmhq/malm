import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createRouter, RouterProvider } from '@tanstack/react-router';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { createApiClient } from '#/lib/api-client';
import { createAuthClient } from '#/lib/auth-client';
import { routeTree } from '#/routeTree.gen';
import '#/styles/app.css';

const queryClient = new QueryClient();
// Set when the app is built for its own address; a self-hosted app calls the server it came from.
const apiAddress = import.meta.env.VITE_API_ADDRESS ?? window.location.origin;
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
