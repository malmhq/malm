import createFetchClient from 'openapi-fetch';
import createQueryClient from 'openapi-react-query';
import { z } from 'zod';

import type { paths } from '#/lib/api-schema.gen';

export const createFetchApiClient = (apiAddress: string) =>
  createFetchClient<paths>({ baseUrl: apiAddress, credentials: 'include' });

export const createApiClient = (apiAddress: string) =>
  createQueryClient(createFetchApiClient(apiAddress));

const configSchema = z.object({ apiAddress: z.string().min(1) });

// Reads config.json for the API address. Missing file or address means the same origin.
export const loadApiAddress = async (): Promise<string> => {
  const response = await fetch('/config.json').catch(() => undefined);
  if (response?.ok !== true) {
    return window.location.origin;
  }
  const config = configSchema.safeParse(await response.json().catch(() => undefined));
  return config.success ? config.data.apiAddress : window.location.origin;
};
