import type { Command } from 'commander';
import {
  isSandboxProvider,
  sandboxProviderList,
  sandboxProviderNames,
  sandboxProvidersWhere,
  secretNameSchema,
} from '@malm/contracts';
import type { SandboxProviderInfo, SandboxSettings } from '@malm/contracts';
import { accountCommand, loadAccount, typedCommand } from '../account.ts';
import { registerConnect, type AccountOptions } from '../connect.ts';
import type { OutputMode } from '../../presentation.ts';
import { printResult } from '../../presentation.ts';
import { CliError } from '../../errors.ts';
import { chooseSandbox, listSandboxes } from './client.ts';
import { sandboxFactWarnings } from './fact-warnings.ts';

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

const providerInfo = (
  settings: SandboxSettings,
  name: string,
  malm: string,
): SandboxProviderInfo => {
  const info = settings.providers.find((provider) => provider.name === name);
  if (info === undefined) {
    throw new CliError({
      code: 'SANDBOX_PROVIDER_UNKNOWN',
      message: `${name} is not a sandbox provider.`,
      hint: `Run ${malm} sandboxes list to see the providers: ${sandboxProviderOr()}.`,
    });
  }
  return info;
};

/**
 * The commands that make a provider usable, in order. The key never appears in them.
 * `malm` carries the server flags; the docs page has none.
 */
export const setupCommands = (
  info: Pick<SandboxProviderInfo, 'blocker' | 'secret'> & {
    name: string;
    credentials: readonly { name: string }[];
  },
  malm = 'malm',
): string[] => {
  if (info.blocker === 'server_key_unavailable') {
    return [];
  }
  if (info.secret !== null) {
    return [`${malm} sandboxes use ${info.name} --secret ${info.secret}`];
  }
  // A secret named after the provider may already exist without every variable, so use a new name.
  const secretName = info.blocker === 'variables_missing' ? `${info.name}-sandbox` : info.name;
  const names = info.credentials.map((credential) => credential.name);
  const create = (flags: string) => `${malm} secrets add ${secretName} --use sandbox ${flags}`;
  const secret = () => {
    if (names.length === 0) {
      return [];
    }
    if (names.length === 1) {
      return [create(`--from-env ${names[0] ?? ''}`)];
    }
    return [
      `jq -n '{${names.map((name) => `${name}: env.${name}`).join(', ')}}' | ${create('--secret-stdin')}`,
    ];
  };
  return [
    ...secret(),
    `${malm} sandboxes use ${info.name}${names.length === 0 ? '' : ` --secret ${secretName}`}`,
  ];
};

// Only a one-credential provider without a key shape can have a stored plain key that is not selected.
const alreadyStored = (info: SandboxProviderInfo, malm: string) =>
  info.credentials.length === 1 && info.credentials[0]?.shape === null
    ? ` If you already stored this key, run ${malm} sandboxes use ${info.name} --secret <its name>.`
    : '';

/** What a provider still lacks and the command that fixes it, or `null` when it is ready. */
const missing = (
  info: SandboxProviderInfo,
  malm: string,
): { message: string; hint: string } | null => {
  const fix = `Run, in order: ${setupCommands(info, malm).join(' ; ')}`;
  switch (info.blocker) {
    case null:
      return null;
    case 'secret_missing':
      return { message: `No active sandbox secret exists for ${info.name}.`, hint: fix };
    case 'variables_missing':
      return {
        message: `No active sandbox secret holds a valid value for all of: ${info.credentials.map((credential) => credential.name).join(', ')}. A variable is missing or holds a value of the wrong shape.`,
        hint: `${fix}. If a secret with that name already exists, choose another name. To fix a value of the wrong shape, run ${malm} secrets replace <name> --secret-stdin.${alreadyStored(info, malm)}`,
      };
    case 'server_key_unavailable':
      return {
        message: `The server cannot use a stored key for ${info.name}: its secret encryption key file is missing or is not the one the secret was saved with.`,
        hint: `Ask whoever runs the Malm server to restore that file (SECRET_KEYS_FILE; a local server keeps it in ~/.malm/server/compose/secret-keys.json). If it is lost and the server has another, save the key again: ${malm} secrets add <new name> --use sandbox, then ${malm} sandboxes use ${info.name} --secret <new name>.`,
      };
  }
};

const showNext = (info: SandboxProviderInfo, malm: string): string => {
  if (info.blocker === 'server_key_unavailable') {
    return `Ask whoever runs the Malm server to restore its secret encryption key file (secret-keys.json), then run ${malm} sandboxes show again.`;
  }
  const run = `Run, in order: ${setupCommands(info, malm).join(' ; ')}`;
  return info.blocker === 'variables_missing'
    ? `${run}${alreadyStored(info, malm).replace(/^ /, '\n')}`
    : run;
};

const readiness = (info: SandboxProviderInfo) =>
  info.ready ? 'ready' : `not ready (${info.blocker ?? 'unknown'})`;

const registerList = (command: Command, accountOptions: AccountOptions, mode: () => OutputMode) => {
  command
    .command('list')
    .description('Show every sandbox provider and whether this organization can use it')
    .action(async () => {
      const account = await loadAccount(accountOptions());
      const malm = accountCommand(account);
      const result = await listSandboxes(account);
      const selected = result.selection.provider;
      const warnings = isSandboxProvider(selected) ? sandboxFactWarnings(selected, true) : [];
      printResult(result, mode(), {
        title: 'Sandbox',
        fields: [
          [
            'Selected',
            [
              selected,
              ...(isSandboxProvider(selected) ? [] : ['no longer supported']),
              ...(result.selection.secret === null ? [] : [`secret ${result.selection.secret}`]),
            ].join(' · '),
          ],
          ...result.providers.map((info) => [info.name, readiness(info)] as const),
          ...(warnings.length === 0 ? [] : [['Warning', warnings.join(' ')] as const]),
        ],
        next: [
          `Run ${malm} sandboxes show <provider> to see what a provider needs, then ${malm} sandboxes use <provider>.`,
          ...warnings.map((warning) => `Warning: ${warning}`),
        ].join('\n'),
        ...(warnings.length === 0 ? {} : { tone: 'warning' as const }),
      });
    });
};

const registerShow = (command: Command, accountOptions: AccountOptions, mode: () => OutputMode) => {
  command
    .command('show')
    .argument('<provider>', sandboxProviderOr())
    .description('Show what a provider needs and the commands that set it up, in order')
    .action(async (provider: string) => {
      const account = await loadAccount(accountOptions());
      const malm = accountCommand(account);
      const info = providerInfo(await listSandboxes(account), provider, malm);
      const commands = setupCommands(info, malm);
      const warnings = sandboxFactWarnings(info.name, true);
      printResult({ ...info, commands }, mode(), {
        title: `Sandbox provider ${info.name}`,
        fields: [
          ['Status', readiness(info)],
          ...info.credentials.map(
            (credential) =>
              [
                credential.name,
                `${credential.description} Create it at ${credential.createAt}.${credential.shape === null ? '' : ` Format: ${credential.shape}.`}`,
              ] as const,
          ),
          ['Keeps the model key out of the sandbox', info.keepsKeyOut ? 'yes' : 'no'],
          ['Caps a sandbox lifetime', info.capsLifetime ? 'yes' : 'no'],
          ['Finds and deletes a leftover sandbox', info.canFindAndDelete ? 'yes' : 'no'],
          ['Run live', info.runLive === null ? 'not run live' : `on Malm ${info.runLive}`],
          ['Commands', commands.join(' ; ')],
          ...(warnings.length === 0 ? [] : [['Warning', warnings.join(' ')] as const]),
        ],
        next: [showNext(info, malm), ...warnings.map((w) => `Warning: ${w}`)].join('\n'),
        ...(warnings.length === 0 ? {} : { tone: 'warning' as const }),
      });
    });
};

const registerUse = (command: Command, accountOptions: AccountOptions, mode: () => OutputMode) => {
  command
    .command('use')
    .argument('<provider>', sandboxProviderOr())
    .description(
      `Choose where this organization’s trials, reviews and analysis run. An API key stays outside ${sandboxProviderList(sandboxProvidersWhere((profile) => profile.keepsKeyOut))}, which have a header proxy; a plan login is delivered into any sandbox`,
    )
    .option(
      '--secret <name>',
      'Name of the sandbox secret holding the provider API key, left out when exactly one ready secret exists for the provider; store it first with malm secrets add <name> --use sandbox; never the key itself',
    )
    .action(async (provider: string, options: { secret?: string }) => {
      checkSecretName(options.secret);
      const account = await loadAccount(accountOptions());
      const malm = accountCommand(account);
      const info = providerInfo(await listSandboxes(account), provider, malm);
      // A named --secret is the server's to decide; without one, say what is missing first.
      const lacking = options.secret === undefined ? missing(info, malm) : null;
      if (lacking !== null) {
        throw new CliError({ code: 'SANDBOX_NOT_READY', ...lacking });
      }
      const result = await chooseSandbox(account, provider, options.secret);
      const fields: [string, string][] = [['Provider', result.selection.provider]];
      if (result.selection.secret !== null) {
        fields.push([
          'Secret',
          options.secret === undefined
            ? `${result.selection.secret} (the only ready sandbox secret)`
            : result.selection.secret,
        ]);
      }
      const warnings = sandboxFactWarnings(info.name, true);
      if (warnings.length > 0) {
        fields.push(['Warning', warnings.join(' ')]);
      }
      printResult(result, mode(), {
        title: `Sandbox set to ${result.selection.provider}`,
        fields,
        next: [
          `Run ${malm} eval execute --evaluation <id> to run trials on ${result.selection.provider}.`,
          ...warnings.map((warning) => `Warning: ${warning}`),
        ].join('\n'),
        ...(warnings.length === 0 ? {} : { tone: 'warning' as const }),
      });
    });
};

/** Whether the chosen secret is the usable one; a disabled one leaves another to choose. */
const isChosen = (
  selection: { provider: string; secret: string | null },
  info: { name: string; secret: string | null },
) => selection.provider === info.name && (info.secret === null || selection.secret === info.secret);

const registerSandboxConnect = (
  command: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
) => {
  // Local Docker takes no key, so it has no dialog.
  const hosted: readonly string[] = sandboxProviderNames.filter((name) => name !== 'docker');
  registerConnect(
    command,
    {
      kind: 'sandbox',
      words: ['sandboxes', 'connect'],
      argument: 'provider',
      description: `Have the person give a sandbox provider key in their browser, which also chooses the provider: ${hosted.join(', ')}. Prints the page; --wait blocks until it is chosen`,
      checkName: (name) => {
        if (!hosted.includes(name)) {
          throw new CliError({
            code: 'SANDBOX_INPUT_INVALID',
            message: 'That sandbox provider takes no key here.',
            hint: `Pass one of: ${hosted.join(', ')}. Local Docker needs no key: ${typedCommand(command)} sandboxes use docker.`,
            exitCode: 2,
          });
        }
      },
      page: (name) => `/settings/sandboxes?connect=${name}`,
      state: async (account, name) => {
        const settings = await listSandboxes(account);
        const malm = accountCommand(account);
        const info = providerInfo(settings, name, malm);
        const lacking = missing(info, malm);
        if (lacking !== null && info.blocker === 'server_key_unavailable') {
          throw new CliError({ code: 'SANDBOX_NOT_READY', ...lacking });
        }
        if (isChosen(settings.selection, info)) {
          return { status: settings.rejected || lacking !== null ? 'pending' : 'connected' };
        }
        return info.secret === null
          ? { status: 'pending' }
          : { status: 'saved', next: ['sandboxes', 'use', name, '--secret', info.secret] };
      },
    },
    { accountOptions, mode },
  );
};

export const registerSandboxCommands = (
  program: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
): void => {
  const command = program
    .command('sandboxes')
    .description(
      'Choose where trials, reviews and analysis run: local Docker or a hosted sandbox provider',
    );
  registerList(command, accountOptions, mode);
  registerShow(command, accountOptions, mode);
  registerUse(command, accountOptions, mode);
  registerSandboxConnect(command, accountOptions, mode);
};
