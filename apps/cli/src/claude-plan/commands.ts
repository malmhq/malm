import { randomUUID } from 'node:crypto';
import type { Command } from 'commander';
import { secretMetadataSchema, toJsonValue } from '@malm/contracts';
import { CliError } from '../errors.ts';
import { printResult, type OutputMode } from '../presentation.ts';
import { planDisplayName } from '@malm/eval-contracts';
import type { z } from 'zod';
import { chatgptPlanAuthJson, readChatgptLogin } from '../chatgpt-plan/login.ts';
import { loadAccount } from '../api-client/account.ts';
import type { accountOptionsSchema } from '../api-client/account.schema.ts';
import { ApiHttpError, requestApiJson } from '../api-client/client.ts';
import { listSecrets, secretPath, type SecretAccount } from '../api-client/secrets/client.ts';
import { needsTerminal, readOpencodeGoPlanValue } from '../opencode-go-plan/commands.ts';
import { claudeOauthTokenPattern } from './claude-plan.schema.ts';
import { readClaudeContainerToken } from './container-token.ts';
import { registerListAndRemove } from './provider-commands.ts';
import { runClaudeSetupToken, runCodexLogin } from './run-login-cli.ts';

type AccountOptions = () => z.infer<typeof accountOptionsSchema>;
type Plan = 'claude-plan' | 'chatgpt-plan' | 'opencode-go-plan';

const tokenVariable = 'CLAUDE_CODE_OAUTH_TOKEN';
const command = 'malm ai-providers add claude-plan';
/** A sign-in or a prompt only on a person's terminal; never with --json or a pipe. */
const interactive = (mode: OutputMode) =>
  mode === 'human' && process.stdin.isTTY && process.stderr.isTTY;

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

/** The hidden paste prompt; bracketed paste lets a token pasted over several lines arrive whole. */
const promptToken = async (): Promise<string> => {
  process.stderr.write(
    'Paste the token claude setup-token printed (input is hidden), then press Enter: \u001b[?2004h',
  );
  try {
    return await readClaudeContainerToken(process.stdin);
  } finally {
    process.stderr.write('\u001b[?2004l\n');
  }
};

/** The token from --from-env, or from claude setup-token and a hidden paste; no flag takes the value. */
const readToken = async (
  fromEnv: string | true | undefined,
  canPrompt: boolean,
): Promise<string> => {
  if (fromEnv !== undefined) {
    return readTokenFromEnv(fromEnv);
  }
  if (!canPrompt) {
    throw invalidArguments(
      'No Claude setup token was given, and this is not an interactive terminal.',
      `Run claude setup-token, export the token as ${tokenVariable}, then run ${command} --from-env.`,
    );
  }
  const failure = await runClaudeSetupToken();
  if (failure) {
    process.stderr.write(`${failure} Paste a token from claude setup-token instead.\n`);
  }
  return promptToken();
};

const readClaudeLogin = async (
  fromEnv: string | true | undefined,
  canPrompt: boolean,
): Promise<string> => {
  const token = (await readToken(fromEnv, canPrompt)).trim();
  if (!claudeOauthTokenPattern.test(token)) {
    throw new CliError({
      code: 'AI_PROVIDER_TOKEN_INVALID',
      message: 'The Claude setup token is not valid.',
      hint: 'Run claude setup-token again and use the value it prints; it starts with sk-ant-oat.',
    });
  }
  return token;
};

/** The ChatGPT login on this machine; when it is missing or expired, `codex login` refreshes it first. */
const readChatgptPlanLogin = async (canPrompt: boolean): Promise<string> => {
  try {
    return chatgptPlanAuthJson(await readChatgptLogin());
  } catch (error) {
    const refreshable =
      error instanceof CliError &&
      (error.code === 'CHATGPT_PLAN_LOGIN_MISSING' || error.code === 'CHATGPT_PLAN_LOGIN_STALE');
    if (!refreshable || !canPrompt) {
      throw error;
    }
  }
  await runCodexLogin();
  return chatgptPlanAuthJson(await readChatgptLogin());
};

/** A member cannot write secrets; say so before any sign-in. A key carries no role and is left to the server. */
const requireAdmin = (account: SecretAccount) => {
  if (account.identity.role === 'org:member') {
    throw new CliError(
      {
        code: 'ORG_ADMIN_REQUIRED',
        message: 'An organization admin must perform this action.',
        hint: 'Check the selected organization and its access status with an administrator.',
      },
      'external',
    );
  }
};

/** A revision that moved or a name that appeared since the list was read. */
const raced = (error: unknown) =>
  error instanceof ApiHttpError &&
  error.status === 409 &&
  ['SECRET_CHANGED', 'SECRET_CONFLICT', 'SECRET_EXISTS'].includes(error.code);

type PlanLogin = { plan: Plan; value: string };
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

const registerPlan = (
  add: Command,
  plan: Plan,
  context: {
    accountOptions: AccountOptions;
    mode: () => OutputMode;
    read: (raw: { fromEnv?: string | true }, canPrompt: boolean) => Promise<string>;
  },
) => {
  const item = add.command(plan);
  if (plan === 'claude-plan') {
    item
      .description(
        'Upload a Claude plan token to the selected server as an encrypted organization secret; the value is never printed. Malm opens claude setup-token, then you paste the token it prints. Needs an organization admin. An eval uses it only when an agent in eval.json sets auth {"kind": "claude-plan"}, and it is delivered into whichever sandbox runs the trial',
      )
      .option(
        '--from-env [variable]',
        `Read the token from this environment variable (default: ${tokenVariable}) instead of opening claude setup-token and pasting`,
      );
  } else if (plan === 'opencode-go-plan') {
    item.description(
      'Sign in to OpenCode for the OpenCode Go plan and upload the login to the selected server as an encrypted organization secret; Malm signs in in a temporary folder, separate from your OpenCode login. Needs an organization admin, an interactive terminal and OpenCode installed; OpenCode 1.x asks for a Go API key from the OpenCode console instead of a browser sign-in. It lasts about 30 days, so run this again after that. An eval uses it only when an opencode-go/... OpenCode agent in eval.json sets auth {"kind": "opencode-go-plan"}',
    );
  } else {
    item.description(
      'Upload the ChatGPT login from this machine (codex login) to the selected server as an encrypted organization secret; it lasts about 10 days, so run this again after that. An eval uses it only when a Codex agent in eval.json sets auth {"kind": "chatgpt-plan"}',
    );
  }
  item.action(async (raw: { fromEnv?: string | true }) => {
    // Account, role and secrets API first: a wrong server or a member must fail before any sign-in.
    const account = await loadAccount(context.accountOptions(), undefined, true);
    requireAdmin(account);
    const listed = await listSecrets(account);
    const value = await context.read(raw, interactive(context.mode()));
    const result = await uploadPlanLogin(account, { plan, value }, listed);
    printResult(result, context.mode(), {
      title: `${planDisplayName(plan)} plan login saved`,
      fields: [
        ['Secret', result.name],
        ['Revision', String(result.revision)],
      ],
      next: `Run malm ai-providers list to see it, then malm eval execute --evaluation <id>; an agent runs on the plan only when eval.json names it ("auth": {"kind": "${plan}"}).${plan === 'claude-plan' ? '' : ` Run this command again in about ${plan === 'chatgpt-plan' ? '10' : '30'} days.`}`,
    });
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
  registerListAndRemove(providers, accountOptions, mode);
  const add = providers.command('add').description('Add or replace a plan login');
  registerPlan(add, 'claude-plan', {
    accountOptions,
    mode,
    read: (raw, canPrompt) => readClaudeLogin(raw.fromEnv, canPrompt),
  });
  registerPlan(add, 'chatgpt-plan', {
    accountOptions,
    mode,
    read: (_raw, canPrompt) => readChatgptPlanLogin(canPrompt),
  });
  registerPlan(add, 'opencode-go-plan', {
    accountOptions,
    mode,
    read: (_raw, canPrompt) => {
      if (!canPrompt) {
        throw needsTerminal();
      }
      return readOpencodeGoPlanValue();
    },
  });
};
