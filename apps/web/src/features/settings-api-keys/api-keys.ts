import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getRouteApi } from '@tanstack/react-router';
import { useCallback } from 'react';

import { apiKeysQuery, createFetchApiClient } from '#/lib/api-client';
import type { components } from '#/lib/api-schema.gen';

export type ApiKey = components['schemas']['apiKeyList']['items'][number];

const routeApi = getRouteApi('/_authenticated/settings');

/** The organization's keys and what reloads them after a change. */
export const useApiKeys = () => {
  const { api, apiAddress, organizationId, canManage } = routeApi.useRouteContext();
  const queryClient = useQueryClient();
  const options = apiKeysQuery(api, organizationId);
  const list = useQuery(options);
  const { queryKey } = options;
  const reload = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey });
  }, [queryClient, queryKey]);
  const client = createFetchApiClient(apiAddress);
  return { client, organizationId, canManage, list, reload };
};
