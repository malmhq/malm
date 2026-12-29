import { randomUUID } from 'node:crypto';
import type { Command } from 'commander';
import { secretMetadataSchema, toJsonValue } from '@malm/contracts';
import { CliError } from '../errors.ts';
import { printResult, type OutputMode } from '../presentation.ts';
import { planDisplayName, claudeOauthTokenPattern } from '@malm/eval-contracts';
import { accountCommand, loadAccount } from '../api-client/account.ts';
import { requireAdmin, type AccountOptions } from '../api-client/connect.ts';
import { ApiHttpError, requestApiJson } from '../api-client/client.ts';
import { listSecrets, secretPath, type SecretAccount } from '../api-client/secrets/client.ts';
import { readClaudeContainerToken } from './container-token.ts';
import { registerProviderCommands } from './provider-commands.ts';
import { runClaudeSetupToken } from './run-login-cli.ts';
import { pollPlanSignIn, startPlanSignIn, type SignInPlan } from './sign-in.ts';

const tokenVariable = 'CLAUDE_CODE_OAUTH_TOKEN';
/** A sign-in or a prompt only on a person's terminal; never with --json or a pipe. */
const interactive = (mode: OutputMode) =>
  mode === 'human' && process.stdin.isTTY && process.stderr.isTTY;

const invalidArguments = (message: string, hint: string) =>
  new CliError({ code: 'INVALID_ARGUMENTS', message, hint, exitCode: 2 });

/** For a caller with no terminal, such as an agent: the person types the token on a web page. */
const connectHint = ({ connect, command }: { connect: string; command: string }) =>
  `Run ${connect}, give the person the address it prints to open in their own browser, then run it with --wait. If it answers that the provider is already saved and prints no address, ask the person to run ${command} in their own terminal.`;

/** The token from a named variable; errors name the variable, never its value. */
const readTokenFromEnv = (
  fromEnv: string | true,
  account: { connect: string; command: string },
): string => {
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
      connectHint(account),
    );
  }
  return value;
};

/** The hidden paste prompt; bracketed paste lets a token pasted over several lines arrive whole. */
const promptToken = async (command: string): Promise<string> => {
  process.stderr.write(
    'Paste the token claude setup-token printed (input is hidden), then press Enter: \u001b[?2004h',
  );
  try {
    return await readClaudeContainerToken(process.stdin, command);
  } finally {
    process.stderr.write('\u001b[?2004l\n');
  }
};

const noSignIn = 'This server has no Claude browser sign-in, so a setup token is used instead.';

/** The token from --from-env, or from claude setup-token and a hidden paste; no flag takes the value. */
const readToken = async (
  fromEnv: string | true | undefined,
  { canPrompt, command, connect }: { canPrompt: boolean; command: string; connect: string },
): Promise<string> => {
  if (fromEnv !== undefined) {
    return readTokenFromEnv(fromEnv, { connect, command });
  }
  if (!canPrompt) {
    throw invalidArguments(
      `${noSignIn} No token was given, and this is not an interactive terminal.`,
      `If ${tokenVariable} is already set (check with test -n), run ${command} --from-env. Otherwise: ${connectHint({ connect, command })}`,
    );
  }
  process.stderr.write(`${noSignIn}\n`);
  const failure = await runClaudeSetupToken();
  if (failure) {
    process.stderr.write(`${failure} Paste a token from claude setup-token instead.\n`);
  }
  return promptToken(command);
};

const readClaudeLogin = async (
  fromEnv: string | true | undefined,
  prompt: { canPrompt: boolean; command: string; connect: string },
): Promise<string> => {
  const token = (await readToken(fromEnv, prompt)).trim();
  if (!claudeOauthTokenPattern.test(token)) {
    throw new CliError({
      code: 'AI_PROVIDER_TOKEN_INVALID',
      message: 'The Claude setup token is not valid.',
      hint:
        fromEnv === undefined
          ? 'Run claude setup-token again and use the value it prints; it starts with sk-ant-oat.'
          : connectHint(prompt),
    });
  }
  return token;
};

/** A revision that moved or a name that appeared since the list was read. */
const raced = (error: unknown) =>
  error instanceof ApiHttpError &&
  error.status === 409 &&
  ['SECRET_CHANGED', 'SECRET_CONFLICT', 'SECRET_EXISTS'].includes(error.code);

type PlanLogin = { plan: 'claude-plan'; value: string };
type SecretList = Awaited<ReturnType<typeof listSecrets>>;

const sendPlanLogin = (account: SecretAccount, login: PlanLogin, listed: SecretList) => {
  const { plan, value } = login;
  const named = listed.items.filter((item) => item.name === plan && item.use === 'plan');
  const current = named.find((item) => item.status === 'active') ?? named[0];
  return requestApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: secretPath(account, current ? `/${current.id}` : ''),
    },
    secretMetadataSchema,
    {
      method: current ? 'PUT' : 'POST',
      statuses: current ? [200] : [201],
      json: toJsonValue(
        current
          ? { expected_revision: current.revision, value }
          : {
              id: randomUUID(),
              name: plan,
              use: 'plan',
              auth: { type: 'static' },
              destinations: [],
              value,
            },
      ),
    },
  );
};

/** Create the plan's organization secret, or replace it at its current revision; one retry when it raced. */
const uploadPlanLogin = async (account: SecretAccount, login: PlanLogin, listed: SecretList) => {
  try {
    return await sendPlanLogin(account, login, listed);
  } catch (error) {
    if (!raced(error)) {
      throw error;
    }
    return sendPlanLogin(account, login, await listSecrets(account));
  }
};

/** A token pasted or read here, then uploaded. */
const uploadClaudeToken = async (
  account: SecretAccount,
  fromEnv: string | true | undefined,
  mode: OutputMode,
) => {
  const listed = await listSecrets(account);
  const value = await readClaudeLogin(fromEnv, {
    canPrompt: interactive(mode),
    command: accountCommand(account, 'ai-providers', 'add', 'claude-plan'),
    connect: accountCommand(account, 'ai-providers', 'connect', 'anthropic'),
  });
  const result = await uploadPlanLogin(account, { plan: 'claude-plan', value }, listed);
  const why = fromEnv === undefined ? `${noSignIn} ` : '';
  printResult(result, mode, {
    title: `${planDisplayName('claude-plan')} plan login saved`,
    fields: [
      ['Secret', result.name],
      ['Revision', String(result.revision)],
    ],
    next: `${why}Run ${accountCommand(account, 'ai-providers', 'list')} to see it, then ${accountCommand(account, 'eval', 'execute', '--evaluation')} <id>; an agent runs on the plan only when eval.json names it ("auth": {"kind": "claude-plan"}).`,
  });
};

const signInDescriptions: Record<SignInPlan, string> = {
  'claude-plan':
    'Save a Claude plan login on the selected server. Where the server has the Claude browser sign-in, it prints an address and a code, then check with --poll. Elsewhere it takes a setup token: Malm opens claude setup-token, then you paste the token it prints; the value is never printed. An eval uses it only when an agent in eval.json sets auth {"kind": "claude-plan"}, and it is delivered into whichever sandbox runs the trial',
  'chatgpt-plan':
    'Sign in to ChatGPT in a browser to save the plan login on the selected server: prints an address and a code, then check with --poll. Needs no terminal and no local Codex. It lasts about 10 days, so run this again after that. An eval uses it only when a Codex agent in eval.json sets auth {"kind": "chatgpt-plan"}',
  'opencode-go-plan':
    'Sign in to OpenCode in a browser to save the OpenCode Go plan login on the selected server: prints an address and a code, then check with --poll. Needs no terminal and no local OpenCode. It lasts about 30 days, so run this again after that. An eval uses it only when an OpenCode agent with "host": "opencode-go" in eval.json sets auth {"kind": "opencode-go-plan"}',
};

const registerSignIn = (
  add: Command,
  plan: SignInPlan,
  { accountOptions, mode }: { accountOptions: AccountOptions; mode: () => OutputMode },
) => {
  const item = add
    .command(plan)
    .description(signInDescriptions[plan])
    .option('--poll <sign-in-id>', 'Check a started sign-in, and save it once it is approved');
  if (plan === 'claude-plan') {
    item.option(
      '--from-env [variable]',
      `Upload the setup token from this environment variable (default: ${tokenVariable}) instead of signing in`,
    );
  }
  item.action(async (raw: { poll?: string; fromEnv?: string | true }) => {
    // Account and role first: a wrong server or a member must fail before any sign-in.
    const account = await loadAccount(accountOptions(), undefined, true);
    requireAdmin(account);
    const context = { account, plan, mode: mode() };
    if (raw.poll !== undefined) {
      await pollPlanSignIn(context, raw.poll);
    } else if (raw.fromEnv !== undefined || !(await startPlanSignIn(context))) {
      await uploadClaudeToken(account, raw.fromEnv, context.mode);
    }
  });
};

export const registerPlanLoginCommands = (
  program: Command,
  accountOptions: AccountOptions,
  mode: () => OutputMode,
): void => {
  const providers = program
    .command('ai-providers')
    .description('See, add and remove the plan logins and model API keys that run agents');
  registerProviderCommands(providers, accountOptions, mode);
  const add = providers.command('add').description('Add or replace a plan login');
  registerSignIn(add, 'claude-plan', { accountOptions, mode });
  registerSignIn(add, 'chatgpt-plan', { accountOptions, mode });
  registerSignIn(add, 'opencode-go-plan', { accountOptions, mode });
};
