import { emailOTPClient, organizationClient } from 'better-auth/client/plugins';
import { createAuthClient as createBetterAuthClient } from 'better-auth/react';

export const createAuthClient = (apiAddress: string) =>
  createBetterAuthClient({
    baseURL: apiAddress,
    fetchOptions: { credentials: 'include' },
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
