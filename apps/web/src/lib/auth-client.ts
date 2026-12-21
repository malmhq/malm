import { createAuthClient as createBetterAuthClient } from 'better-auth/react';

export const createAuthClient = (apiAddress: string) =>
  createBetterAuthClient({
    baseURL: apiAddress,
    fetchOptions: { credentials: 'include' },
  });
