import { useInfiniteQuery } from '@tanstack/react-query';
import { useRouteContext } from '@tanstack/react-router';
import createFetchClient from 'openapi-fetch';

import type { components, paths } from '#/lib/api-schema.gen';

type Page = components['schemas']['evaluationList'];

const firstPage: string | undefined = undefined;

/**
 * The evaluations page by page, in the order the API returns them. The openapi-react-query
 * infinite hook always sends a first cursor (`0`), which the API rejects, so this calls the
 * typed fetch client directly.
 */
export const useEvaluations = (organizationId: string, query: string) => {
  const { apiAddress } = useRouteContext({ from: '__root__' });
  return useInfiniteQuery({
    queryKey: ['evaluations', organizationId, query],
    initialPageParam: firstPage,
    getNextPageParam: (page: Page) => page.next_cursor ?? undefined,
    select: (data) => data.pages.flatMap((page: Page) => page.items),
    queryFn: async ({ pageParam, signal }): Promise<Page> => {
      const client = createFetchClient<paths>({ baseUrl: apiAddress, credentials: 'include' });
      const { data, error } = await client.GET('/v1/orgs/{orgId}/evaluations', {
        signal,
        params: {
          path: { orgId: organizationId },
          query: {
            ...(query === '' ? {} : { q: query }),
            ...(pageParam === undefined ? {} : { cursor: pageParam }),
          },
        },
      });
      if (data === undefined) {
        throw new Error(error?.error.message ?? 'Could not load evaluations.');
      }
      return data;
    },
  });
};
