import { aiProviderListSchema } from '@malm/eval-contracts';
import type { loadAccount } from './account.ts';
import { requestApiJson } from './client.ts';

/** How the organization is connected to each model provider. `connected` means it still works. */
export const listAiProviders = ({
  origin,
  key,
  identity,
}: Awaited<ReturnType<typeof loadAccount>>) =>
  requestApiJson(
    { origin, key, path: `/v1/orgs/${identity.organization.id}/ai-providers` },
    aiProviderListSchema,
  );
