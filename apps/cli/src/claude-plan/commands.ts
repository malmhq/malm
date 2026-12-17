import type { Command } from 'commander';
import { CliError } from '../errors.ts';
import { printResult, type OutputMode } from '../presentation.ts';
import type { z } from 'zod';
import { chatgptPlanAuthJson, readChatgptLogin } from '../chatgpt-plan/login.ts';
import { loadAccount } from '../api-client/account.ts';
import type { accountOptionsSchema } from '../api-client/account.schema.ts';
import { selectSecret, saveSecret } from '../api-client/secrets/client.ts';
import { claudeOauthTokenPattern } from './claude-plan.schema.ts';
import { readClaudeContainerToken } from './container-token.ts';
import { runClaudeSetupToken, runCodexLogin } from './run-login-cli.ts';

type AccountOptions = () => z.infer<typeof accountOptionsSchema>;
type Plan = 'claude-plan' | 'chatgpt-plan';

const tokenVariable = 'CLAUDE_CODE_OAUTH_TOKEN';
const command = 'malm ai-providers add claude-plan';
const interactive = () => process.stdin.isTTY && process.stderr.isTTY;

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

/** The hidden paste prompt; the fallback when claude setup-token cannot supply a token. */
const promptToken = async (): Promise<string> => {
  process.stderr.write('Claude setup token from claude setup-token (input is hidden): ');
  const token = await readClaudeContainerToken(process.stdin);
  process.stderr.write('\n');
  return token;
};

/** The token from --from-env, from claude setup-token, or from a hidden prompt; no flag takes the value. */
const readToken = async (fromEnv: string | true | undefined): Promise<string> => {
  if (fromEnv !== undefined) {
    return readTokenFromEnv(fromEnv);
  }
  if (!interactive()) {
    throw invalidArguments(
      'No Claude setup token was given, and this is not an interactive terminal.',
      `Run claude setup-token, export the token as ${tokenVariable}, then run ${command} --from-env.`,
    );
  }
  const token = await runClaudeSetupToken();
  if (token) {
    return token;
  }
  process.stderr.write(
    'Could not get a token from claude setup-token; paste the token it prints instead.\n',
  );
  return promptToken();
};

const readClaudeLogin = async (fromEnv: string | true | undefined): Promise<string> => {
  const token = (await readToken(fromEnv)).trim();
  if (!claudeOauthTokenPattern.test(token)) {
    throw new CliError({
      code: 'AI_PROVIDER_TOKEN_INVALID',
      message: 'The Claude setup token is not valid.',
      hint: 'Run claude setup-token again and use the value it prints; it starts with sk-ant-oat.',
    });
  }
  return token;
};

/** The ChatGPT login on this machine; when it is missing or stale, `codex login` refreshes it first. */
const readChatgptPlanLogin = async (): Promise<string> => {
  try {
    return chatgptPlanAuthJson(await readChatgptLogin());
  } catch (error) {
    const refreshable =
      error instanceof CliError &&
      (error.code === 'CHATGPT_PLAN_LOGIN_MISSING' || error.code === 'CHATGPT_PLAN_LOGIN_STALE');
    if (!refreshable || !interactive()) {
      throw error;
    }
  }
  await runCodexLogin();
  return chatgptPlanAuthJson(await readChatgptLogin());
};

/** Create the plan's organization secret, or replace it at its current revision. */
const uploadPlanLogin = async (accountOptions: AccountOptions, plan: Plan, value: string) => {
  const account = await loadAccount(accountOptions());
  const current = await selectSecret(account, plan);
  return saveSecret(account, {
    name: plan,
    action: current ? 'replace' : 'add',
    use: 'plan',
    human: false,
    value,
  });
};

const registerPlan = (
  add: Command,
  plan: Plan,
  context: {
    accountOptions: AccountOptions;
    mode: () => OutputMode;
    read: (raw: { fromEnv?: string | true }) => Promise<string>;
  },
) => {
  const item = add.command(plan);
  if (plan === 'claude-plan') {
    item
      .description(
        'Upload a Claude plan token (from claude setup-token) to the selected server as an encrypted organization secret; the value is never printed. An eval uses it only when an agent in eval.json sets auth {"kind": "claude-plan"}, and it is delivered into whichever sandbox runs the trial',
      )
      .option(
        '--from-env [variable]',
        `Read the token from this environment variable (default: ${tokenVariable}) instead of running claude setup-token`,
      );
  } else {
    item.description(
      'Upload the ChatGPT login from this machine (codex login) to the selected server as an encrypted organization secret; it lasts about 10 days, so run this again after that. An eval uses it only when a Codex agent in eval.json sets auth {"kind": "chatgpt-plan"}',
    );
  }
  item.action(async (raw: { fromEnv?: string | true }) => {
    const result = await uploadPlanLogin(context.accountOptions, plan, await context.read(raw));
    printResult(result, context.mode(), {
      title: `${plan === 'claude-plan' ? 'Claude' : 'ChatGPT'} plan login saved`,
      fields: [
        ['Secret', result.name],
        ['Revision', String(result.revision)],
      ],
      next: `Run malm eval execute --evaluation <id>; an agent runs on the plan only when eval.json names it ("auth": {"kind": "${plan}"}).${plan === 'chatgpt-plan' ? ' Run this command again in about 10 days.' : ''}`,
    });
  });
};

export const registerPlanLoginCommands = (
  program: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
): void => {
  const add = program
    .command('ai-providers')
    .description('Upload the plan logins that run agents on the selected server')
    .command('add')
    .description('Add or replace a plan login');
  registerPlan(add, 'claude-plan', {
    accountOptions,
    mode,
    read: (raw) => readClaudeLogin(raw.fromEnv),
  });
  registerPlan(add, 'chatgpt-plan', { accountOptions, mode, read: readChatgptPlanLogin });
};
