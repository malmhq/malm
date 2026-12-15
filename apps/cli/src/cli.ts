import { Command, type CommanderError } from 'commander';
import { CliError } from './errors.ts';
import { registerCommands } from './commands.ts';
import { apiClientError } from './api-client/client.ts';
import { accountOptionsSchema, defaultProfile } from './api-client/account.schema.ts';
import { registerAccountCommands } from './api-client/account-commands.ts';
import { registerStatusCommand } from './api-client/management/status-command.ts';
import { outputMode, printResult } from './presentation.ts';
import { registerSecretCommands } from './api-client/secrets/commands.ts';
import { registerSandboxCommands } from './api-client/sandboxes/commands.ts';
import { registerEvaluationCommands } from './api-client/evals/commands.ts';
import { registerApiKeyCommands } from './api-client/api-keys.ts';

declare const MALM_CLI_VERSION: string;

const createProgram = () =>
  new Command()
    .name('malm')
    .description(
      'Malm runs agents on real tasks against your product’s CLI, MCP server or plugin, and grades what they did.\n\nDocs for agents: https://docs.malmhq.com/llms.txt\nInstall the Malm Skills for your account: malm skills install --global\nStart in an evaluation project: malm eval setup --init\nInspect local progress: malm status',
    )
    .version(MALM_CLI_VERSION)
    .option('--json', 'Emit one stable JSON result')
    .option(
      '--api-origin <origin>',
      'API origin; overrides MALM_API_ORIGIN and the recorded local server; with no record and none given, commands fail',
    )
    .option(
      '--profile <name>',
      'Saved sign-in name; it never chooses a server. With a recorded local server, default means its sign-in',
      defaultProfile,
    )
    .option('--org <id>', 'Require this organization ID')
    .option('--allow-loopback-http', 'Allow synthetic HTTP on a literal loopback origin only')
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
  registerAccountCommands(program, options, mode);
  registerStatusCommand(program, { options, mode, packageRoot });
  registerSecretCommands(program, options, mode);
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

const inputErrorMessage = (selected: Command, missing?: string) => {
  if (missing) {
    return `Missing required input: ${missing}.`;
  }
  // The loop stops at the first argument that names no subcommand of a command that has some.
  const next = selected.args[0];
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
  return new CliError({
    code: 'INVALID_ARGUMENTS',
    message: inputErrorMessage(selected, missing),
    hint: `Run ${argv.join(' ')} --help.`,
    exitCode: 2,
    details: {
      cause_code: error.code,
      ...(missing ? { missing } : {}),
      next_action: { argv: [...argv, '--help'], cwd: process.cwd() },
    },
  });
};
