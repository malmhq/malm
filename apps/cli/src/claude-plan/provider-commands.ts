import type { Command } from 'commander';
import type { z } from 'zod';
import {
  aiProviderListSchema,
  modelProviderSchema,
  planAuthSchema,
  planDisplayName,
  servedModelsSchema,
} from '@malm/eval-contracts';
import { CliError } from '../errors.ts';
import { accountCommand, loadAccount } from '../api-client/account.ts';
import type { accountOptionsSchema } from '../api-client/account.schema.ts';
import { requestApiJson } from '../api-client/client.ts';
import { registerConnect } from '../api-client/connect.ts';
import { listSecrets, saveSecret, selectSecret } from '../api-client/secrets/client.ts';
import { printResult, type OutputMode } from '../presentation.ts';

type AccountOptions = () => z.infer<typeof accountOptionsSchema>;

const listServedModels = (account: Awaited<ReturnType<typeof loadAccount>>) =>
  requestApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: `/v1/orgs/${account.identity.organization.id}/models`,
    },
    servedModelsSchema,
  );

const registerList = (
  providers: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  providers
    .command('list')
    .description(
      'Show the plan logins and model API keys saved for the selected organization: kind, secret name, provider and status; never a value',
    )
    .action(async () => {
      const account = await loadAccount(accountOptions());
      const { items } = await listSecrets(account);
      const saved = items.filter((item) => item.use === 'plan' || item.use === 'model');
      const notAdded = planAuthSchema.options.filter(
        (plan) => !saved.some((item) => item.use === 'plan' && item.name === plan),
      );
      const stale = saved.filter((item) => item.sign_in_required_since);
      const signInAgain = (name: string) =>
        accountCommand(account, 'ai-providers', 'add', planAuthSchema.parse(name));
      printResult({ providers: saved, not_added: notAdded }, mode(), {
        title: 'AI providers',
        fields: [
          ...saved.map((item): [string, string] => {
            const plan = planAuthSchema.safeParse(item.name).data;
            return [
              item.name,
              [
                item.use === 'plan' ? 'plan login' : 'model key',
                item.use === 'plan' && plan ? planDisplayName(plan) : item.name,
                item.status,
                `r${String(item.revision)}`,
                ...(item.sign_in_required_since
                  ? [
                      `needs a new sign-in since ${item.sign_in_required_since} · run ${signInAgain(item.name)}`,
                    ]
                  : []),
              ].join(' · '),
            ];
          }),
          ...notAdded.map((plan): [string, string] => [
            plan,
            `not added · run ${accountCommand(account, 'ai-providers', 'add', plan)}`,
          ]),
        ],
        next: stale[0]
          ? `Run ${stale.map((item) => signInAgain(item.name)).join(' and ')} to sign in again.`
          : `Run ${accountCommand(account, 'ai-providers', 'add')} <plan> or ${accountCommand(account, 'secrets', 'add')} <provider> --use model to add one, or ${accountCommand(account, 'ai-providers', 'remove')} <name> to remove one.`,
      });
    });
};

const registerModels = (
  providers: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  providers
    .command('models')
    .description(
      'List the model names each host serves, for eval.json. A listed name does not prove your key or plan offers it',
    )
    .action(async () => {
      const account = await loadAccount(accountOptions());
      const result = await listServedModels(account);
      printResult(result, mode(), {
        title: 'Served models',
        fields: result.hosts.map(({ host, listed, models }): [string, string] => [
          host,
          listed ? models.join(', ') : 'not checked: this server cannot list this host now',
        ]),
        next: `Write a model as lab/name in eval.json, then run ${accountCommand(account, 'eval', 'setup')}.`,
      });
    });
};

const registerRemove = (
  providers: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  providers
    .command('remove <name>')
    .description(
      'Remove a plan login or model API key; blocks future credential delivery but does not revoke it at the provider or stop running work',
    )
    .action(async (name: string) => {
      const account = await loadAccount(accountOptions());
      const selected = await selectSecret(account, name);
      if (selected?.use !== 'plan' && selected?.use !== 'model') {
        throw new CliError({
          code: 'AI_PROVIDER_NOT_FOUND',
          message: selected
            ? `${name} is a ${selected.use} secret, not a plan login or model key.`
            : `No plan login or model key is named ${name}.`,
          hint: selected
            ? `Run ${accountCommand(account, 'secrets', 'delete', name)} to remove it.`
            : `Run ${accountCommand(account, 'ai-providers', 'list')} to see the names.`,
        });
      }
      const result = await saveSecret(account, {
        name,
        action: 'delete',
        human: mode() === 'human',
      });
      printResult(result, mode(), {
        title: 'AI provider removed',
        fields: [
          ['Secret', result.name],
          ['Use', result.use],
        ],
        next: `Run ${accountCommand(account, 'ai-providers', 'list')} to check what remains.`,
      });
    });
};

const registerProviderConnect = (
  providers: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  const names: readonly string[] = modelProviderSchema.options;
  registerConnect(
    providers,
    {
      kind: 'ai-provider',
      words: ['ai-providers', 'connect'],
      argument: 'provider',
      description: `Have the person connect a provider in their browser, by plan sign-in or API key: ${names.join(', ')}. Prints the page; --wait blocks until it is saved`,
      checkName: (name) => {
        if (!names.includes(name)) {
          throw new CliError({
            code: 'INVALID_ARGUMENTS',
            message: 'That is not an AI provider.',
            hint: `Pass one of: ${names.join(', ')}.`,
            exitCode: 2,
          });
        }
      },
      page: (name) => `/settings/ai-providers?connect=${name}`,
      state: async (account, name) => {
        const { items, claude_sign_in: claudeSignIn } = await requestApiJson(
          {
            origin: account.origin,
            key: account.key,
            path: `/v1/orgs/${account.identity.organization.id}/ai-providers`,
          },
          aiProviderListSchema,
        );
        const saved = items.find((item) => item.id === name);
        const dead = saved !== undefined && 'sign_in_required_since' in saved;
        if (dead && name === 'anthropic' && !claudeSignIn) {
          throw new CliError(
            {
              code: 'PLAN_SIGN_IN_UNAVAILABLE',
              message:
                'The Claude plan login needs a new sign-in, which this server cannot do in the browser.',
              hint: `Run ${accountCommand(account, 'ai-providers', 'add', 'claude-plan')}.`,
            },
            'external',
          );
        }
        const connected = saved?.state === 'connected' && !dead;
        return { status: connected ? 'connected' : 'pending' };
      },
    },
    { accountOptions, mode },
  );
};

export const registerListAndRemove = (
  providers: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  registerList(providers, accountOptions, mode);
  registerModels(providers, accountOptions, mode);
  registerRemove(providers, accountOptions, mode);
  registerProviderConnect(providers, accountOptions, mode);
};
