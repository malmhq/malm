/** The server's plan sign-in, as the web app uses it: start it, then check it with --poll. */
import {
  planSignInSchema,
  planSignInStatusSchema,
  resourceIdSchema,
  toJsonValue,
} from '@malm/contracts';
import { planDisplayName } from '@malm/eval-contracts';
import { accountArguments, accountCommand } from '../api-client/account.ts';
import { ApiHttpError, requestApiJson } from '../api-client/client.ts';
import { listSecrets, type SecretAccount } from '../api-client/secrets/client.ts';
import { CliError } from '../errors.ts';
import { printResult, type OutputMode } from '../presentation.ts';

export type SignInPlan = 'claude-plan' | 'chatgpt-plan' | 'opencode-go-plan';
type Context = { account: SecretAccount; plan: SignInPlan; mode: OutputMode };

const root = (account: SecretAccount) =>
  `/v1/orgs/${account.identity.organization.id}/plan-sign-ins`;

/** `plan-sign-ins` shipped in 0.5.4; it has accepted an API key since 0.7.0. */
const tooOld = (version: string) =>
  new CliError({
    code: 'PLAN_SIGN_IN_SERVER_TOO_OLD',
    message: `This server is too old for this sign-in: it needs Malm server ${version} or newer.`,
    hint: `Update the server to ${version} or newer, then run the command again.`,
  });

const serverTooOld = (error: unknown, account: SecretAccount) => {
  if (!(error instanceof ApiHttpError)) {
    return error;
  }
  if (error.status === 404) {
    return tooOld('0.5.4');
  }
  // A member is refused before this, so a key that is refused is an older server's rule.
  return error.status === 403 && account.identity.actor.kind === 'api-key'
    ? tooOld('0.7.0')
    : error;
};

const command = ({ account, plan }: Context, id: string) => [
  'malm',
  ...accountArguments(account),
  'ai-providers',
  'add',
  plan,
  '--poll',
  id,
];

const startAgain = ({ account, plan }: Context) =>
  `Run ${accountCommand(account, 'ai-providers', 'list')} to see whether the plan was saved; if not, run ${accountCommand(account, 'ai-providers', 'add', plan)} again.`;

/**
 * Why this server cannot start a Claude sign-in: not configured (501), or older than the flow
 * (400 and 404, or a refused key). Claude then falls back to a pasted setup token.
 */
const noClaudeSignIn = (error: unknown, account: SecretAccount) =>
  error instanceof ApiHttpError &&
  ([400, 404, 501].includes(error.status) ||
    (error.status === 403 && account.identity.actor.kind === 'api-key'));

/**
 * Starts a sign-in and prints what the person approves on the provider's own page. Returns
 * false, having printed nothing, when the server has no Claude sign-in.
 */
export const startPlanSignIn = async (context: Context) => {
  const { account, plan, mode } = context;
  const started = await requestApiJson(
    { origin: account.origin, key: account.key, path: root(account) },
    planSignInSchema,
    { method: 'POST', statuses: [201], json: toJsonValue({ plan }) },
  ).catch((error: unknown) => {
    if (plan === 'claude-plan' && noClaudeSignIn(error, account)) {
      return undefined;
    }
    throw serverTooOld(error, account);
  });
  if (started === undefined) {
    return false;
  }
  const argv = command(context, started.id);
  printResult(
    {
      status: 'pending',
      plan,
      server: account.origin,
      ...started,
      next_action: { argv, cwd: process.cwd() },
    },
    mode,
    {
      title: `Approve the ${planDisplayName(plan)} plan sign-in in your browser`,
      fields: [
        ['Server', account.origin],
        ['Plan', planDisplayName(plan)],
        ['Open', started.verification_uri],
        ['Code', started.user_code],
        ['Expires', started.expires_at],
      ],
      next: `Approving adds your plan to the server above; do not enter a code someone else sent you. After approving, run:\n${argv.join(' ')}`,
    },
  );
  return true;
};

const renewal: Record<SignInPlan, string> = {
  'claude-plan': '',
  'chatgpt-plan': ' Run this command again in about 10 days.',
  'opencode-go-plan': ' Run this command again in about 30 days.',
};

/** Asks the server once; it saves the login as soon as the provider has approved it. */
export const pollPlanSignIn = async (context: Context, id: string) => {
  const { account, plan: named, mode } = context;
  if (!resourceIdSchema.safeParse(id).success) {
    throw new CliError({
      code: 'INVALID_ARGUMENTS',
      message: 'The sign-in id after --poll is not valid.',
      hint: `Start a new sign-in:\n${accountCommand(account, 'ai-providers', 'add', named)}`,
    });
  }
  const ended = (message: string, of: Context = context) =>
    new CliError({ code: 'PLAN_SIGN_IN_ENDED', message, hint: startAgain(of) });
  const checked = await requestApiJson(
    {
      origin: account.origin,
      key: account.key,
      path: `${root(account)}/${encodeURIComponent(id)}/check`,
    },
    planSignInStatusSchema,
    { method: 'POST' },
  ).catch((error: unknown) => {
    throw error instanceof ApiHttpError && error.status === 404
      ? ended('This sign-in is over: it was finished, replaced or never started.')
      : error;
  });
  // The server saves the plan the sign-in was started for, whatever this command names.
  const { plan } = checked;
  const actual = { ...context, plan };
  const mixUp =
    plan === named
      ? ''
      : `This sign-in is for the ${planDisplayName(plan)} plan, not ${planDisplayName(named)}. `;
  if (checked.status === 'expired') {
    throw ended(`${mixUp}The code expired before it was approved.`, actual);
  }
  if (checked.status === 'denied') {
    throw new CliError({
      code: 'PLAN_SIGN_IN_DENIED',
      message: `${mixUp}The sign-in was refused at the provider, so nothing was saved.`,
      hint: `Run ${accountCommand(account, 'ai-providers', 'add', plan)} again.`,
    });
  }
  if (checked.status === 'pending') {
    const argv = command(actual, id);
    printResult(
      {
        status: 'pending',
        plan,
        server: account.origin,
        id,
        interval_seconds: checked.interval_seconds,
        next_action: { argv, cwd: process.cwd() },
      },
      mode,
      {
        title: 'Not approved yet',
        fields: [
          ['Server', account.origin],
          ['Plan', planDisplayName(plan)],
        ],
        next: `${mixUp}Approve the code in your browser, wait ${String(checked.interval_seconds)} seconds, then run:\n${argv.join(' ')}`,
      },
    );
    return;
  }
  const { items } = await listSecrets(account);
  const saved = items.find((item) => item.name === plan && item.status === 'active');
  if (!saved) {
    throw ended(`${mixUp}The sign-in was approved, but the plan is not saved now.`, actual);
  }
  printResult(saved, mode, {
    title: `${planDisplayName(plan)} plan login saved`,
    fields: [
      ['Secret', saved.name],
      ['Revision', String(saved.revision)],
    ],
    next: `${mixUp}Run ${accountCommand(account, 'ai-providers', 'list')} to see it, then ${accountCommand(account, 'eval', 'execute', '--evaluation')} <id>; an agent runs on the plan only when eval.json names it ("auth": {"kind": "${plan}"}).${renewal[plan]}`,
  });
};
