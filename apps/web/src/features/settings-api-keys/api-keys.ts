import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useCallback } from 'react';

import { createFetchApiClient } from '#/lib/api-client';
import type { components } from '#/lib/api-schema.gen';

export type ApiKey = components['schemas']['apiKeyList']['items'][number];

const routeApi = getRouteApi('/_authenticated/settings');
const listPath = '/v1/orgs/{orgId}/api-keys';

/** The organization's keys and what reloads them after a change. */
export const useApiKeys = () => {
  const { api, apiAddress, organizationId, canManage } = routeApi.useRouteContext();
  const queryClient = useQueryClient();
  const options = api.queryOptions('get', listPath, {
    params: { path: { orgId: organizationId } },
  });
  const list = useQuery(options);
  const { queryKey } = options;
  const reload = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey });
  }, [queryClient, queryKey]);
  const client = createFetchApiClient(apiAddress);
  return { client, organizationId, canManage, list, reload };
};
