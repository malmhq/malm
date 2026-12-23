import { emailOTPClient, organizationClient } from 'better-auth/client/plugins';
import { createAuthClient as createBetterAuthClient } from 'better-auth/react';

import { loadError, loadFetch } from '#/lib/error-message';

export const createAuthClient = (apiAddress: string) =>
  createBetterAuthClient({
    baseURL: apiAddress,
    fetchOptions: { credentials: 'include', customFetchImpl: loadFetch },
    plugins: [
      organizationClient({
        schema: {
          organization: {
            additionalFields: {
              domain: { type: 'string', required: false, input: false },
              domainJoin: { type: 'boolean', required: false },
            },
          },
        },
      }),
      emailOTPClient(),
    ],
  });

/** The session, or null when signed out. A check that failed throws: it does not mean signed out. */
export const readSession = async (authClient: ReturnType<typeof createAuthClient>) => {
  const { data, error } = await authClient.getSession();
  if (error !== null) {
    throw loadError(error);
  }
  return data;
};
