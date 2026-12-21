import createFetchClient from 'openapi-fetch';
import createQueryClient from 'openapi-react-query';

import type { paths } from '#/lib/api-schema.gen';

export const createApiClient = (apiAddress: string) =>
  createQueryClient(createFetchClient<paths>({ baseUrl: apiAddress, credentials: 'include' }));
