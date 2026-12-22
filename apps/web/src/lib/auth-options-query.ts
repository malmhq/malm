import type { createApiClient } from '#/lib/api-client';

export const authOptionsQuery = (api: ReturnType<typeof createApiClient>) =>
  api.queryOptions('get', '/v1/public/auth-options');
