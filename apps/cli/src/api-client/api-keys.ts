import { Option, type Command } from 'commander';
import type { z } from 'zod';
import { apiKeyCreatedSchema, apiKeyLifetimeDaysSchema, apiKeyListSchema } from '@malm/contracts';
import { apiKeyRevokeResponseSchema } from './api-keys.schema.ts';
import type { accountOptionsSchema } from './account.schema.ts';
import { accountCommand, loadAccount } from './account.ts';
import { cliErrors } from '../errors.ts';
import { requestApiJson } from './client.ts';
import { printResult, type OutputMode } from '../presentation.ts';

type ApiKeyAccount = Awaited<ReturnType<typeof loadAccount>>;

export const apiKeysPath = (account: ApiKeyAccount, suffix = '') =>
  `/v1/orgs/${account.identity.organization.id}/api-keys${suffix}`;

/** Undefined keeps the server's default of 90 days; null asks for no expiry. */
const lifetimeFrom = (options: { expiresInDays?: string; expiry: boolean }) => {
  if (!options.expiry) {
    return null;
  }
  if (options.expiresInDays === undefined) {
    return undefined;
  }
  const days = apiKeyLifetimeDaysSchema.safeParse(Number(options.expiresInDays));
  if (!days.success) {
    throw cliErrors.invalidArguments('--expires-in-days takes a whole number from 1 to 365.');
  }
  return days.data;
};

/** Creates a key; `key` is the secret and appears in this response only. */
export const createApiKey = (account: ApiKeyAccount, name: string, days?: number | null) =>
  requestApiJson(
    { origin: account.origin, key: account.key, path: apiKeysPath(account) },
    apiKeyCreatedSchema,
    {
      method: 'POST',
      statuses: [201],
      json: { name, ...(days === undefined ? {} : { expires_in_days: days }) },
    },
  );

export const listApiKeys = (account: ApiKeyAccount) =>
  requestApiJson(
    { origin: account.origin, key: account.key, path: apiKeysPath(account) },
    apiKeyListSchema,
  );

export const deleteApiKey = async (account: ApiKeyAccount, id: string) => {
  await requestApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: apiKeysPath(account, `/${encodeURIComponent(id)}`),
    },
    apiKeyRevokeResponseSchema,
    {
      method: 'DELETE',
      statuses: [204],
    },
  );
  return { id, deleted: true };
};

export const registerApiKeyCommands = (
  program: Command,
  account: () => z.infer<typeof accountOptionsSchema>,
  mode: () => OutputMode,
) => {
  const keys = program
    .command('api-keys')
    .description(
      'Manage organization API keys (valid 90 days unless you choose otherwise); needs a browser sign-in, and an admin to create or delete',
    );

  keys
    .command('create <name>')
    .description('Create an organization API key and show it once')
    .option('--expires-in-days <days>', 'Days the key is valid, 1 to 365 (default: 90)')
    .addOption(
      new Option('--no-expiry', 'Make a key that stays valid until you delete it').conflicts(
        'expiresInDays',
      ),
    )
    .action(async (name: string, options: { expiresInDays?: string; expiry: boolean }) => {
      const days = lifetimeFrom(options);
      const selected = await loadAccount(account());
      const created = await createApiKey(selected, name, days);
      printResult(created, mode(), {
        title: 'Organization API key created',
        fields: [
          ['Name', created.name],
          ['Start', created.start],
          ['Key', created.key],
          ['Expires', created.expires_at ?? 'never'],
        ],
        next: 'Store this key now; it is shown only once and will not be shown again.',
      });
    });

  keys
    .command('list')
    .description('List this organization’s API keys without their secrets')
    .action(async () => {
      const selected = await loadAccount(account());
      const result = await listApiKeys(selected);
      printResult(result, mode(), {
        title: 'Organization API keys',
        fields: result.items.map((key): [string, string] => [
          `${key.name} · ${key.start}`,
          `Expires ${key.expires_at ?? 'never'} · last used ${key.last_used_at ?? 'never'}`,
        ]),
        next: `Run ${accountCommand(selected, 'api-keys', 'create')} <name> to add a key, or ${accountCommand(selected, 'api-keys', 'delete')} <api_key_id> to revoke one.`,
      });
    });

  keys
    .command('delete <api_key_id>')
    .description('Delete an organization API key; the next request with it is refused')
    .action(async (apiKeyId: string) => {
      const selected = await loadAccount(account());
      const result = await deleteApiKey(selected, apiKeyId);
      printResult(result, mode(), {
        title: 'Organization API key deleted',
        fields: [['Key', result.id]],
        next: `Run ${accountCommand(selected, 'api-keys', 'list')} to check the remaining keys.`,
      });
    });
};
