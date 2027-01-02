import { Command, type CommanderError } from 'commander';
import { CliError } from './errors.ts';
import { registerCommands } from './commands.ts';
import { apiClientError } from './api-client/client.ts';
import { typedArguments } from './api-client/account-guidance.ts';
import { accountOptionsSchema, defaultProfile } from './api-client/account.schema.ts';
import { registerAccountCommands } from './api-client/account-commands.ts';
import { registerStatusCommand } from './api-client/management/status-command.ts';
import { outputMode, printResult, shellArgument } from './presentation.ts';
import { registerPlanLoginCommands } from './claude-plan/commands.ts';
import { registerSecretCommands } from './api-client/secrets/commands.ts';
import { registerSandboxCommands } from './api-client/sandboxes/commands.ts';
import { registerEvaluationCommands } from './api-client/evals/commands.ts';
import { registerApiKeyCommands } from './api-client/api-keys.ts';

declare const MALM_CLI_VERSION: string;

const createProgram = () =>
  new Command()
    .name('malm')
    .description(
      'Malm runs agents on real tasks against your product’s CLI, MCP server or plugin, and grades what they did.\n\nDocs for agents: https://docs.malmhq.com/llms.txt\nMalm Skills install by themselves; repair: malm skills install --global\nStart in an evaluation project: malm eval setup --init\nCheck eval.json offline: malm format --check ./eval.json\nInspect local progress: malm status',
    )
    .version(MALM_CLI_VERSION)
    .option(
      '--json',
      'Print one JSON result; automatic without a terminal. execution show --watch, connect --wait and server logs print progress lines first',
    )
    .option(
      '--api-origin <origin>',
      'API origin; overrides MALM_API_ORIGIN, then the server of the last login from this MALM_HOME or the recorded local server, whichever was chosen most recently; with none of them, commands fail',
    )
    .option(
      '--profile <name>',
      'Saved sign-in name; it also keeps the server of its last login. MALM_API_KEY overrides it, but a server chosen only by the last login or the local record needs --api-origin or MALM_API_ORIGIN to accept that key',
      defaultProfile,
    )
    .option('--org <id>', 'Require this organization ID')
    .option(
      '--allow-loopback-http',
      'Allow synthetic HTTP on a literal loopback origin only; the recorded local server needs no flag',
    )
    // The root action below would otherwise remove the implicit `help [command]`.
    .helpCommand(true)
    .exitOverride()
    .configureOutput({
      writeErr: () => {},
      writeOut: (text) => {
        if (process.argv.includes('--json')) {
          printResult(
            text === `${MALM_CLI_VERSION}\n` ? { version: MALM_CLI_VERSION } : { help: text },
            'json',
            { title: 'Help', next: 'Run malm <command> --help for a command’s options.' },
          );
        } else {
          process.stdout.write(text);
        }
      },
    });

export const createCli = (packageRoot: string): Command => {
  const program = createProgram();
  const mode = () => outputMode(program.opts()['json'] === true);
  const options = () => {
    const result = accountOptionsSchema.safeParse(program.opts());
    if (!result.success) {
      throw apiClientError('OPTIONS_INVALID', 'The account options are invalid.');
    }
    return result.data;
  };
  program.action(() => {
    program.outputHelp();
  });
  // Commander prints help for `--help` before it rejects an unknown command.
  program.addHelpText('beforeAll', ({ command }) => {
    const word = unknownWord(command);
    if (command.commands.length > 0 && word !== undefined && !word.startsWith('-')) {
      command.error(`error: unknown command '${word}'`, { code: 'commander.unknownCommand' });
    }
    return '';
  });
  registerAccountCommands(program, options, mode);
  registerStatusCommand(program, { options, mode, packageRoot });
  registerSecretCommands(program, options, mode);
  registerPlanLoginCommands(program, options, mode);
  registerSandboxCommands(program, options, mode);
  registerEvaluationCommands({ program, account: options, mode, packageRoot });
  registerApiKeyCommands(program, options, mode);
  registerCommands(program, packageRoot);
  return program;
};

/** Walks the parsed arguments down to the deepest command they name. */
const selectedCommand = (program: Command) => {
  const argv = ['malm'];
  let selected = program;
  for (;;) {
    const child = selected.commands.find((command) => command.name() === selected.args[0]);
    if (!child) {
      return { selected, argv };
    }
    argv.push(child.name());
    selected = child;
  }
};

const editDistance = (a: string, b: string) => {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++) {
      const cost = a.charAt(i) === b.charAt(j) ? 0 : 1;
      next.push(Math.min((row[j + 1] ?? 0) + 1, (next[j] ?? 0) + 1, (row[j] ?? 0) + cost));
    }
    row = next;
  }
  return row[b.length] ?? 0;
};

/** The first argument, or the command `help` was asked about. */
const unknownWord = ({ args }: Command) => (args[0] === 'help' ? args[1] : args[0]);

/** Words people try at the top level that name no command and resemble none. */
const intendedCommands: Record<string, string[]> = {
  init: ['eval', 'setup', '--init'],
  auth: ['login'],
  mcp: ['eval', 'setup', '--init'],
};

/** What the unknown word most likely meant, as the arguments to run instead. */
const suggestedCommand = (selected: Command) => {
  const intended = selected.parent ? undefined : intendedCommands[unknownWord(selected) ?? ''];
  if (intended) {
    return intended;
  }
  const closest = closestCommand(selected);
  return closest === undefined ? undefined : [closest];
};

/** The subcommand within 2 edits (or a third of the word) of the unknown word, or that begins it. */
const closestCommand = (selected: Command) => {
  const word = unknownWord(selected);
  if (word === undefined || word.startsWith('-') || selected.commands.length === 0) {
    return undefined;
  }
  const limit = Math.max(2, Math.floor(word.length / 3));
  return selected.commands
    .map((command) => ({ name: command.name(), distance: editDistance(word, command.name()) }))
    .filter(({ name, distance }) => name !== 'help' && (distance <= limit || word.startsWith(name)))
    .sort((a, b) => a.distance - b.distance)[0]?.name;
};

const inputErrorMessage = (selected: Command, missing?: string) => {
  if (missing) {
    return `Missing required input: ${missing}.`;
  }
  // The loop stops at the first argument that names no subcommand of a command that has some.
  const next = unknownWord(selected);
  if (selected.commands.length > 0 && next !== undefined && !next.startsWith('-')) {
    const commands = selected.commands
      .map((command) => command.name())
      .filter((name) => name !== 'help');
    return `Unknown command '${next}'. Commands: ${commands.join(', ')}.`;
  }
  return 'Invalid command input. Check the selected command’s usage.';
};

export const commandInputError = (program: Command, error: CommanderError) => {
  const { selected, argv } = selectedCommand(program);
  const missing = error.message.match(
    /(?:required option|missing required argument) '([^']+)'/u,
  )?.[1];
  const suggestion = missing ? undefined : suggestedCommand(selected);
  // A suggestion may reach a server; --help never does.
  const next = suggestion
    ? ['malm', ...typedArguments(program), ...argv.slice(1), ...suggestion]
    : [...argv, '--help'];
  return new CliError({
    code: 'INVALID_ARGUMENTS',
    message: inputErrorMessage(selected, missing),
    hint: suggestion
      ? `Did you mean ${next.map(shellArgument).join(' ')}?`
      : `Run ${argv.join(' ')} --help.`,
    exitCode: 2,
    details: {
      cause_code: error.code,
      ...(missing ? { missing } : {}),
      next_action: { argv: next, cwd: process.cwd() },
    },
  });
};
