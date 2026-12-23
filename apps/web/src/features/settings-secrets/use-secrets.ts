import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';

import { createFetchApiClient, removeSecret, secretsQuery } from '#/lib/api-client';
import type { Secret } from '#/lib/api-client';
import { assertOk } from '#/lib/error-message';

const list = '/v1/orgs/{orgId}/secrets';
const one = '/v1/orgs/{orgId}/secrets/{secretId}';

type Client = ReturnType<typeof createFetchApiClient>;

const changes = (client: Client, orgId: string) => {
  const at = (secretId: string) => ({ path: { orgId, secretId } });
  return {
    create: async (input: { name: string; value: string; destinations: string[] }) => {
      assertOk(
        await client.POST(list, {
          params: { path: { orgId } },
          body: { ...input, use: 'trial', auth: { type: 'static' } },
        }),
      );
    },
    replace: async ({ secret, value }: { secret: Secret; value: string }) => {
      assertOk(
        await client.PUT(one, {
          params: at(secret.id),
          body: { expected_revision: secret.revision, value },
        }),
      );
    },
    remove: async (secret: Secret) => {
      await removeSecret(client, orgId, secret);
    },
  };
};

/** The organization's secrets and the three ways to change one; every change reads the list again. */
export const useSecrets = () => {
  const { api, apiAddress, organizationId } = useRouteContext({
    from: '/_authenticated/settings',
  });
  const queryClient = useQueryClient();
  const change = changes(createFetchApiClient(apiAddress), organizationId);
  const options = secretsQuery(api, organizationId);
  // Also after a failure: a stale revision or a taken name means the list on screen is old.
  const onSettled = async () => {
    await queryClient.invalidateQueries({ queryKey: options.queryKey });
  };
  return {
    secrets: useQuery(options),
    create: useMutation({ mutationFn: change.create, onSettled }),
    replace: useMutation({ mutationFn: change.replace, onSettled }),
    remove: useMutation({ mutationFn: change.remove, onSettled }),
  };
};
