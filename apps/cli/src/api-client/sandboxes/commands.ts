import type { Command } from 'commander';
import type { z } from 'zod';
import {
  sandboxProviderList,
  sandboxProviderNames,
  sandboxProvidersWhere,
  secretNameSchema,
} from '@malm/contracts';
import type { accountOptionsSchema } from '../account.schema.ts';
import { loadAccount } from '../account.ts';
import type { OutputMode } from '../../presentation.ts';
import { printResult } from '../../presentation.ts';
import { CliError } from '../../errors.ts';
import { chooseSandbox, listSandboxes } from './client.ts';
import { modelKeyInSandboxWarning } from './model-key-warning.ts';

type AccountOptions = () => z.infer<typeof accountOptionsSchema>;

/**
 * `--secret` names a secret; it never carries the key. The API decides provider
 * and secret combinations, so their codes stay the server's.
 */
/** Names as help text: `docker, e2b or slashinfra`. */
const sandboxProviderOr = () => {
  const names: readonly string[] = sandboxProviderNames;
  return `${names.slice(0, -1).join(', ')} or ${names.at(-1) ?? ''}`;
};

const checkSecretName = (secret: string | undefined) => {
  if (secret !== undefined && !secretNameSchema.safeParse(secret).success) {
    throw new CliError({
      code: 'SANDBOX_INPUT_INVALID',
      message: 'The secret name is invalid.',
      hint: 'Pass the secret’s name (lowercase letters, digits and dashes, starting with a letter), never the key itself.',
    });
  }
};

const registerList = (command: Command, accountOptions: AccountOptions, mode: () => OutputMode) => {
  command
    .command('list')
    .description(`Show where this organization runs trials: ${sandboxProviderOr()}`)
    .action(async () => {
      const account = await loadAccount(accountOptions());
      const result = await listSandboxes(account);
      const selected = result.selection.provider;
      const warning = modelKeyInSandboxWarning(selected);
      printResult(result, mode(), {
        title: 'Sandbox',
        fields: [
          [
            'Selected',
            result.selection.secret === null
              ? selected
              : `${selected} · secret ${result.selection.secret}`,
          ],
          ['Available', result.providers.map((provider) => provider.name).join(', ')],
          ...(warning === null ? [] : [['Warning', warning] as const]),
        ],
        next: [
          'Run malm sandboxes use <provider> to choose where this organization’s trials run.',
          ...(warning === null ? [] : [`Warning: ${warning}`]),
        ].join('\n'),
        ...(warning === null ? {} : { tone: 'warning' as const }),
      });
    });
};

const registerUse = (command: Command, accountOptions: AccountOptions, mode: () => OutputMode) => {
  command
    .command('use')
    .argument('<provider>', sandboxProviderOr())
    .description(
      `Choose where this organization’s trials run. An API key stays outside ${sandboxProviderList(sandboxProvidersWhere((profile) => profile.keepsKeyOut))}, which have a header proxy; a plan login is delivered into any sandbox`,
    )
    .option(
      '--secret <name>',
      'Name of the sandbox secret holding the provider API key; store it first with malm secrets add <name> --use sandbox; never the key itself',
    )
    .action(async (provider: string, options: { secret?: string }) => {
      checkSecretName(options.secret);
      const account = await loadAccount(accountOptions());
      const result = await chooseSandbox(account, provider, options.secret);
      const fields: [string, string][] = [['Provider', result.selection.provider]];
      if (result.selection.secret !== null) {
        fields.push(['Secret', result.selection.secret]);
      }
      const warning = modelKeyInSandboxWarning(result.selection.provider);
      if (warning !== null) {
        fields.push(['Warning', warning]);
      }
      printResult(result, mode(), {
        title: `Sandbox set to ${result.selection.provider}`,
        fields,
        next: [
          `Run malm eval execute --evaluation <id> to run trials on ${result.selection.provider}.`,
          ...(warning === null ? [] : [`Warning: ${warning}`]),
        ].join('\n'),
        ...(warning === null ? {} : { tone: 'warning' as const }),
      });
    });
};

export const registerSandboxCommands = (
  program: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
): void => {
  const command = program
    .command('sandboxes')
    .description('Choose where trials run: local Docker, E2B or SlashInfra');
  registerList(command, accountOptions, mode);
  registerUse(command, accountOptions, mode);
};
