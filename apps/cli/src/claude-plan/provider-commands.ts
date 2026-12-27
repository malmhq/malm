import type { Command } from 'commander';
import type { z } from 'zod';
import { planAuthSchema, planDisplayName } from '@malm/eval-contracts';
import { CliError } from '../errors.ts';
import { accountCommand, loadAccount } from '../api-client/account.ts';
import type { accountOptionsSchema } from '../api-client/account.schema.ts';
import { listSecrets, saveSecret, selectSecret } from '../api-client/secrets/client.ts';
import { printResult, type OutputMode } from '../presentation.ts';

type AccountOptions = () => z.infer<typeof accountOptionsSchema>;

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

export const registerListAndRemove = (
  providers: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  registerList(providers, accountOptions, mode);
  registerRemove(providers, accountOptions, mode);
};
