import { useMutation, useQueryClient } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';

import type { ProviderInfo } from '#/features/settings-sandboxes/providers';
import { createFetchApiClient } from '#/lib/api-client';
import { errorMessage } from '#/lib/error-message';

const routeApi = getRouteApi('/_authenticated/settings/sandboxes');

export const useSandboxSettings = () => {
  const { api, organizationId } = routeApi.useRouteContext();
  return api.queryOptions('get', '/v1/orgs/{orgId}/sandbox', {
    params: { path: { orgId: organizationId } },
  });
};

/** One plain value, or a JSON object for a provider with several variables. */
const secretValue = (info: ProviderInfo, values: string[]) =>
  info.credentials.length === 1
    ? (values[0] ?? '')
    : JSON.stringify(
        Object.fromEntries(info.credentials.map(({ name }, index) => [name, values[index]])),
      );

const saveSecret = async (
  client: ReturnType<typeof createFetchApiClient>,
  { orgId, name, value }: { orgId: string; name: string; value: string },
) => {
  const params = { path: { orgId } };
  const listed = await client.GET('/v1/orgs/{orgId}/secrets', { params });
  if (listed.data === undefined) {
    throw new Error(errorMessage(listed.error));
  }
  const saved = listed.data.items.find(
    (secret) => secret.name === name && secret.status === 'active' && secret.use === 'sandbox',
  );
  const { error } =
    saved === undefined
      ? await client.POST('/v1/orgs/{orgId}/secrets', {
          params,
          body: { name, value, use: 'sandbox', auth: { type: 'static' }, destinations: [] },
        })
      : await client.PUT('/v1/orgs/{orgId}/secrets/{secretId}', {
          params: { path: { orgId, secretId: saved.id } },
          body: { value, expected_revision: saved.revision },
        });
  if (error !== undefined) {
    throw new Error(errorMessage(error));
  }
};

/**
 * Chooses a provider. With `values`, first stores them as the sandbox secret `secretName`,
 * replacing an active one of that name, so a retry after a refused value works.
 */
export const useChooseSandbox = () => {
  const { apiAddress, organizationId } = routeApi.useRouteContext();
  const settings = useSandboxSettings();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      info,
      secretName,
      values,
    }: {
      info: ProviderInfo;
      secretName: string;
      values?: string[];
    }) => {
      const client = createFetchApiClient(apiAddress);
      if (values !== undefined) {
        const value = secretValue(info, values);
        await saveSecret(client, { orgId: organizationId, name: secretName, value });
      }
      const { error } = await client.PUT('/v1/orgs/{orgId}/sandbox', {
        params: { path: { orgId: organizationId } },
        body: { provider: info.name, secret: secretName },
      });
      if (error !== undefined) {
        throw new Error(errorMessage(error));
      }
    },
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: settings.queryKey });
    },
  });
};
