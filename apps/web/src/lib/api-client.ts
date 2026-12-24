import createFetchClient from 'openapi-fetch';
import createQueryClient from 'openapi-react-query';
import { z } from 'zod';

import type { components, paths } from '#/lib/api-schema.gen';
import { assertOk, loadFetch } from '#/lib/error-message';

export const createFetchApiClient = (apiAddress: string) =>
  createFetchClient<paths>({ baseUrl: apiAddress, credentials: 'include', fetch: loadFetch });

export const createApiClient = (apiAddress: string) =>
  createQueryClient(createFetchApiClient(apiAddress));

export type Secret = components['schemas']['secretMetadata'];

/** The organization's secrets, as every tab reads and reloads them. */
export const secretsQuery = (api: ReturnType<typeof createApiClient>, orgId: string) =>
  api.queryOptions('get', '/v1/orgs/{orgId}/secrets', { params: { path: { orgId } } });

/** Each AI provider and how the organization is connected to it. */
export const aiProvidersQuery = (api: ReturnType<typeof createApiClient>, orgId: string) =>
  api.queryOptions('get', '/v1/orgs/{orgId}/ai-providers', { params: { path: { orgId } } });

export const apiKeysQuery = (api: ReturnType<typeof createApiClient>, orgId: string) =>
  api.queryOptions('get', '/v1/orgs/{orgId}/api-keys', { params: { path: { orgId } } });

export const sandboxQuery = (api: ReturnType<typeof createApiClient>, orgId: string) =>
  api.queryOptions('get', '/v1/orgs/{orgId}/sandbox', { params: { path: { orgId } } });

export const usageQuery = (api: ReturnType<typeof createApiClient>, orgId: string) =>
  api.queryOptions('get', '/v1/orgs/{orgId}/usage', { params: { path: { orgId } } });

export const removeSecret = async (
  client: ReturnType<typeof createFetchApiClient>,
  orgId: string,
  { id, revision }: Secret,
) => {
  assertOk(
    await client.DELETE('/v1/orgs/{orgId}/secrets/{secretId}', {
      params: { path: { orgId, secretId: id } },
      body: { expected_revision: revision },
    }),
  );
};

const configSchema = z.object({ apiAddress: z.string().min(1) });

// Reads config.json for the API address. Missing file or address means the same origin.
export const loadApiAddress = async (): Promise<string> => {
  const response = await fetch('/config.json').catch(() => null);
  if (response?.ok !== true) {
    return window.location.origin;
  }
  const config = configSchema.safeParse(await response.json().catch(() => null));
  return config.success ? config.data.apiAddress : window.location.origin;
};
