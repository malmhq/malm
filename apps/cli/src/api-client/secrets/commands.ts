import type { Command } from 'commander';
import { CliError } from '../../errors.ts';
import {
  secretAuthSchema,
  secretOAuthStartReceiptSchema,
  secretUseSchema,
  toJsonValue,
  type SecretUse,
} from '@malm/contracts';
import type { AccountOptions } from '../connect.ts';
import { accountArguments, accountCommand, loadAccount, typedCommand } from '../account.ts';
import { registerSecretConnect } from './connect.ts';
import { readLocalJson } from '../files/local.ts';
import { requestApiJson } from '../client.ts';
import type { OutputMode } from '../../presentation.ts';
import { printResult } from '../../presentation.ts';
import { saveSecret, selectSecret, listSecrets, secretPath, parseScope } from './client.ts';

export const authorizeSecret = async (
  account: Awaited<ReturnType<typeof loadAccount>>,
  name: string,
  poll = false,
) => {
  const selected = await selectSecret(account, name);
  if (!selected) {
    throw new CliError({
      code: 'SECRET_NOT_FOUND',
      message: 'Named secret not found in this organization.',
      hint: 'Run secrets list with the intended profile, API origin and organization.',
    });
  }
  if (selected.auth.type !== 'oauth2') {
    throw new CliError({
      code: 'SECRET_OAUTH_NOT_REQUIRED',
      message:
        'This secret uses supplied credentials. Test its actual interface during eval preparation.',
      hint: 'Use eval setup and an explicit connection_check command if the CLI/plugin needs a connection probe.',
    });
  }
  const result = await requestApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: secretPath(account, `/${selected.id}/oauth/${poll ? 'poll' : 'authorize'}`),
    },
    secretOAuthStartReceiptSchema,
    { method: 'POST', json: toJsonValue({ expected_revision: selected.revision }) },
  );
  return {
    ...result,
    secret: name,
    revision: selected.revision,
    next_action:
      result.status === 'authorized'
        ? null
        : {
            argv: ['malm', ...accountArguments(account), 'secrets', 'authorize', name, '--poll'],
          },
  };
};
type SaveAction = 'add' | 'replace' | 'delete';
type SaveOptions = {
  use?: string;
  destination?: string[];
  fromEnv?: string;
  oauthConfig?: string;
  secretStdin?: boolean;
};

const registerList = (command: Command, accountOptions: AccountOptions, mode: () => OutputMode) => {
  command
    .command('list')
    .description('Show names, uses, destinations and authorization status')
    .action(async () => {
      const account = await loadAccount(accountOptions());
      const result = await listSecrets(account);
      printResult(result, mode(), {
        title: 'Organization secrets',
        fields: result.items.map((item) => [
          item.name,
          [
            item.use,
            item.status,
            item.check_status,
            `r${String(item.revision)}`,
            ...item.destinations,
          ].join(' · '),
        ]),
        next: `Reference a secret by name in eval setup, or run ${accountCommand(account, 'secrets', 'authorize')} <name> to authorize one.`,
      });
    });
};

const registerAuthorize = (
  command: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  command
    .command('authorize <name>')
    .description('Start standard OAuth consent; --poll checks consent without starting again')
    .option('--poll', 'Poll an existing browser/device authorization')
    .action(async (name: string, options: { poll?: boolean }) => {
      const result = await authorizeSecret(
        await loadAccount(accountOptions()),
        name,
        options.poll === true,
      );
      const fields: [string, string][] = [['Secret', name]];
      if (result.authorization_url) {
        fields.push(['Open', result.authorization_url]);
      }
      if (result.verification_uri) {
        fields.push(['Open', result.verification_uri]);
      }
      if (result.user_code) {
        fields.push(['Code', result.user_code]);
      }
      printResult(result, mode(), {
        title:
          result.status === 'authorized'
            ? 'Secret authorized'
            : 'Complete authorization in your browser',
        fields,
        next: 'Return to eval setup after authorization. This has not started an evaluation.',
      });
    });
};

const inputError = (message: string, hint: string) =>
  new CliError({ code: 'SECRET_INPUT_INVALID', message, hint });

const checkSaveInput = (options: SaveOptions) => {
  if (options.fromEnv !== undefined && options.secretStdin === true) {
    throw inputError(
      'Choose --from-env or --secret-stdin, not both.',
      'Check secrets --help and supply the value through one input method.',
    );
  }
};

const useHint =
  'Pass --use trial for a value delivered into trials, model for a model provider key, or sandbox for a sandbox provider key.';

/** Only a trial secret is sent to destinations, and it needs at least one. */
const checkDestinations = (use: SecretUse, destinations: string[] | undefined) => {
  if (use === 'trial' && !destinations?.length) {
    throw new CliError({
      code: 'SECRET_DESTINATION_INVALID',
      message: 'A trial secret needs at least one approved destination origin.',
      hint: 'Pass --destination <https-origin> for each origin of the product the value is for.',
    });
  }
  if (use !== 'trial' && destinations?.length) {
    throw new CliError({
      code: 'SECRET_DESTINATION_INVALID',
      message: `A ${use} secret takes no destinations; only trial secrets are sent to destination origins.`,
      hint: 'Run the command again without --destination.',
    });
  }
};

/** Commander requires --use on `add`; the stored use never changes afterwards. */
const addUse = (action: SaveAction, options: SaveOptions) => {
  if (action !== 'add') {
    return {};
  }
  const parsed = secretUseSchema.safeParse(options.use);
  if (!parsed.success) {
    throw inputError(`--use must be trial, model or sandbox, not ${options.use ?? ''}.`, useHint);
  }
  checkDestinations(parsed.data, options.destination);
  parseScope(options.destination ?? []);
  return { use: parsed.data };
};

const oauthInput = async (path: string | undefined) =>
  path ? { auth: await readLocalJson(path, secretAuthSchema) } : {};

const saveInput = async (options: SaveOptions) => ({
  destinations: options.destination ?? [],
  ...(options.fromEnv === undefined ? {} : { fromEnv: options.fromEnv }),
  ...(await oauthInput(options.oauthConfig)),
  secretStdin: options.secretStdin === true,
});

const savedNext = (
  action: SaveAction,
  result: { name: string; use: string; auth: { type: string } },
  account: Awaited<ReturnType<typeof loadAccount>>,
) => {
  if (action === 'delete') {
    return `Run ${accountCommand(account, 'secrets', 'list')} to check the remaining secrets.`;
  }
  if (result.use === 'sandbox') {
    return `Run ${accountCommand(account, 'sandboxes', 'use')} <provider> --secret ${result.name} to run trials on a provider.`;
  }
  if (result.use !== 'trial') {
    return `eval.json cannot reference this secret. Run ${accountCommand(account, 'ai-providers', 'list')} to check it.`;
  }
  return result.auth.type === 'oauth2'
    ? 'Complete secrets authorize, then rerun eval setup. Actual interface access is checked separately.'
    : `Reference it in eval.json as { "secret": "${result.name}" }, then rerun eval setup.`;
};

const saveCommand = (command: Command, action: SaveAction) => {
  const item = command
    .command(`${action} <name>`)
    .description(
      action === 'delete'
        ? 'Block future credential delivery; does not revoke at the provider or stop running work'
        : 'Save one encrypted value; never put the value in arguments',
    );
  if (action === 'add') {
    item
      .addHelpText('after', () => {
        const malm = typedCommand(command);
        return [
          '',
          'The value is never an argument. Give it in one of these ways:',
          '  At a hidden prompt, in your own terminal:',
          `    ${malm} secrets add anthropic --use model`,
          '  From an environment variable:',
          `    ${malm} secrets add anthropic --use model --from-env ANTHROPIC_API_KEY`,
          '  From a pipe:',
          `    printenv EXAMPLE_API_TOKEN | ${malm} secrets add example-api --use trial --destination https://api.example.com --secret-stdin`,
        ].join('\n');
      })
      .requiredOption(
        '--use <use>',
        'Who receives the value: trial, model or sandbox. Name a model secret after its provider: anthropic, openai, deepseek or opencode-go',
      )
      .option('--destination <origins...>', 'Approved HTTPS origins; trial secrets only')
      .option('--oauth-config <path>', 'Nonsecret standard OAuth client configuration JSON');
  }
  if (action !== 'delete') {
    item
      .option('--from-env <VAR>', 'Read the value from this environment variable')
      .option('--secret-stdin', 'Read the value from an approved pipe');
  }
  return item;
};

const registerSave = (
  command: Command,
  action: SaveAction,
  context: { accountOptions: AccountOptions; mode: () => OutputMode },
) => {
  saveCommand(command, action).action(async (name: string, options: SaveOptions) => {
    checkSaveInput(options);
    const use = addUse(action, options);
    const account = await loadAccount(context.accountOptions());
    const result = await saveSecret(account, {
      ...(await saveInput(options)),
      ...use,
      name,
      action,
      human: context.mode() === 'human',
    });
    printResult(result, context.mode(), {
      title: action === 'delete' ? 'Secret deleted' : 'Secret saved',
      fields: [
        ['Secret', result.name],
        ['Use', result.use],
        ['Authorization', result.check_status],
      ],
      next: savedNext(action, result, account),
    });
  });
};

export const registerSecretCommands = (
  program: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  const command = program
    .command('secrets')
    .description('Manage encrypted organization secrets for CLI, MCP and plugin evals');
  registerList(command, accountOptions, mode);
  registerAuthorize(command, accountOptions, mode);
  registerSecretConnect(command, accountOptions, mode);
  for (const action of ['add', 'replace', 'delete'] as const) {
    registerSave(command, action, { accountOptions, mode });
  }
};
