import type { Command } from 'commander';
import { CliError } from '../errors.ts';
import { printResult, type OutputMode } from '../presentation.ts';
import { claudePlanProfile } from './connection.ts';
import { readClaudeContainerToken, saveClaudeContainerToken } from './container-token.ts';

const tokenVariable = 'CLAUDE_CODE_OAUTH_TOKEN';
const command = 'malm ai-providers add claude-plan';

const invalidArguments = (message: string, hint: string) =>
  new CliError({ code: 'INVALID_ARGUMENTS', message, hint, exitCode: 2 });

/** The token from a named variable; errors name the variable, never its value. */
const readTokenFromEnv = (fromEnv: string | true): string => {
  const name = fromEnv === true ? tokenVariable : fromEnv;
  // A token pasted in place of a name must not be echoed back in an error.
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) {
    throw invalidArguments(
      'The --from-env value is not an environment variable name.',
      `Pass the variable name, such as --from-env ${tokenVariable}, not the value.`,
    );
  }
  const value = process.env[name]?.trim();
  if (!value) {
    throw invalidArguments(
      `The ${fromEnv === true ? name : '--from-env'} environment variable is unset or empty.`,
      `Run claude setup-token, export the token as ${tokenVariable}, then run ${command} --from-env.`,
    );
  }
  return value;
};

/** The token from a named variable or a hidden prompt; no flag takes the value. */
const readToken = async (fromEnv: string | true | undefined): Promise<string> => {
  if (fromEnv !== undefined) {
    return readTokenFromEnv(fromEnv);
  }
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw invalidArguments(
      'No Claude setup token was given, and this is not an interactive terminal.',
      `Run claude setup-token, export the token as ${tokenVariable}, then run ${command} --from-env.`,
    );
  }
  process.stderr.write('Claude setup token from claude setup-token (input is hidden): ');
  const token = await readClaudeContainerToken(process.stdin);
  process.stderr.write('\n');
  return token;
};

export const registerClaudePlanCommands = (program: Command, mode: () => OutputMode): void => {
  program
    .command('ai-providers')
    .description(
      'Save the plan login that runs agents on the local server. The ChatGPT plan needs no command here: run codex login on this machine and set auth {"kind": "chatgpt-plan"} on a Codex agent in eval.json. The OpenCode Go plan needs none either: run opencode auth login opencode and choose "OpenCode account" (OpenCode 1.x: opencode auth login --provider opencode-go) and set auth {"kind": "opencode-go-plan"} on an opencode-go/... OpenCode agent',
    )
    .command('add')
    .description('Add a plan login')
    .command('claude-plan')
    .description(
      'Save a Claude plan token (from claude setup-token) on this machine; the value is never printed. An eval uses it only when an agent in eval.json sets auth {"kind": "claude-plan"}, and it is delivered into whichever sandbox runs the trial',
    )
    .option(
      '--from-env [variable]',
      `Read the token from this environment variable (default: ${tokenVariable}) instead of a hidden prompt`,
    )
    .action(async (raw: { fromEnv?: string | true }) => {
      const result = await saveClaudeContainerToken(
        claudePlanProfile,
        await readToken(raw.fromEnv),
      );
      printResult(result, mode(), {
        title: 'Claude plan token saved',
        next: 'Run malm eval execute --evaluation <id>; a Claude agent runs on the plan only when eval.json names it ("auth": {"kind": "claude-plan"}).',
      });
    });
};
