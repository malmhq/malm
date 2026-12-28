/**
 * Hands a key or sign-in to the person: prints the web page whose dialog takes it, and with
 * --wait asks the server until it is saved. No value ever passes through this CLI.
 */
import { setTimeout as sleep } from 'node:timers/promises';
import type { Command } from 'commander';
import type { z } from 'zod';
import { CliError } from '../errors.ts';
import { printProgress, printResult, type OutputMode } from '../presentation.ts';
import { openSignedIn } from '../server/browser-sign-in.ts';
import { accountArguments, accountCommand, loadAccount } from './account.ts';
import type { accountOptionsSchema } from './account.schema.ts';

export type AccountOptions = () => z.infer<typeof accountOptionsSchema>;
type Account = Awaited<ReturnType<typeof loadAccount>>;

/** `saved`: a key is already there and only a command is left, so the person has nothing to do. */
export type ConnectState =
  { status: 'connected' | 'pending' } | { status: 'saved'; next: string[] };

type Connect = {
  kind: 'ai-provider' | 'sandbox' | 'secret';
  /** The command words before the name, such as `['ai-providers', 'connect']`. */
  words: readonly [string, string];
  argument: string;
  description: string;
  /** Refuses a name no page can take, before any request. */
  checkName: (name: string) => void;
  /** The Settings address whose dialog takes the value. */
  page: (name: string) => string;
  state: (account: Account, name: string) => Promise<ConnectState>;
};

const defaultWaitSeconds = 600;
const pollMs = 2000;

/** A member cannot write secrets; say so before any sign-in. A key carries no role and is left to the server. */
export const requireAdmin = (account: Account) => {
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

const waitSeconds = (value: string | true): number => {
  const seconds = value === true ? defaultWaitSeconds : Number(value);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) {
    throw new CliError({
      code: 'INVALID_ARGUMENTS',
      message: '--wait takes whole seconds from 1 to 3600.',
      hint: 'Leave the number out to wait 10 minutes.',
      exitCode: 2,
    });
  }
  return seconds;
};

const handOff = (connect: Connect, account: Account, name: string) => {
  const url = `${account.origin}${connect.page(name)}`;
  const argv = ['malm', ...accountArguments(account), ...connect.words, name, '--wait'];
  return {
    url,
    command: accountCommand(account, ...connect.words, name, '--wait'),
    next_action: { argv, cwd: process.cwd(), url },
  };
};

const printConnected = (
  connect: Connect,
  { account, name, mode }: { account: Account; name: string; mode: OutputMode },
) => {
  printResult({ status: 'connected', kind: connect.kind, name, server: account.origin }, mode, {
    title: `${name} is saved`,
    fields: [['Server', account.origin]],
    next: 'Continue with the eval: nothing more is needed from the person here.',
  });
};

const printWaiting = (url: string, opened: boolean, mode: OutputMode) => {
  const message = opened
    ? `Opened ${url} signed in, in the default browser. Waiting for the person to finish there.`
    : `Waiting for the person to finish at ${url}`;
  if (mode === 'json') {
    process.stdout.write(`${JSON.stringify({ event: 'progress', message, url })}\n`);
  } else {
    printProgress(mode, message);
  }
};

/** Asks until it is saved or the time is up. */
const saved = async (
  connect: Connect,
  { account, name, seconds }: { account: Account; name: string; seconds: number },
) => {
  const deadline = Date.now() + seconds * 1000;
  for (;;) {
    const { status } = await connect.state(account, name);
    const left = deadline - Date.now();
    if (status === 'connected' || left <= 0) {
      return status === 'connected';
    }
    await sleep(Math.min(pollMs, left));
  }
};

const waitFor = async (
  connect: Connect,
  {
    account,
    name,
    mode,
    seconds,
  }: { account: Account; name: string; mode: OutputMode; seconds: number },
) => {
  const context = { account, name, mode };
  if ((await connect.state(account, name)).status === 'connected') {
    printConnected(connect, context);
    return;
  }
  const { url, command, next_action } = handOff(connect, account, name);
  // On the local server the person needs no password: their browser opens signed in.
  const close = await openSignedIn({
    origin: account.origin,
    organizationId: account.identity.organization.id,
    to: connect.page(name),
  });
  try {
    printWaiting(url, close !== undefined, mode);
    if (await saved(connect, { account, name, seconds })) {
      printConnected(connect, context);
      return;
    }
  } finally {
    await close?.();
  }
  throw new CliError({
    code: 'CONNECT_WAIT_TIMED_OUT',
    message: `${name} was not saved within ${String(seconds)} seconds.`,
    hint: `Ask the person to open ${url} and finish there, then run:\n${command}`,
    retryable: true,
    details: { url, next_action },
  });
};

const offer = async (
  connect: Connect,
  { account, name, mode }: { account: Account; name: string; mode: OutputMode },
) => {
  const state = await connect.state(account, name);
  if (state.status === 'connected') {
    printConnected(connect, { account, name, mode });
    return;
  }
  const base = { kind: connect.kind, name, server: account.origin };
  if (state.status === 'saved') {
    const argv = ['malm', ...accountArguments(account), ...state.next];
    const run = accountCommand(account, ...state.next);
    printResult({ status: 'saved', ...base, next_action: { argv, cwd: process.cwd() } }, mode, {
      title: `A key for ${name} is already saved`,
      next: `Run ${run}`,
    });
    return;
  }
  const { url, command, next_action } = handOff(connect, account, name);
  const { organization } = account.identity;
  printResult({ status: 'pending', ...base, url, organization, next_action }, mode, {
    title: 'The person finishes this in their browser',
    fields: [
      ['Open', url],
      ['Server', account.origin],
      ['Organization', organization.name ?? organization.id],
    ],
    next: `Give the person the address above to open in their own browser; they sign in and type or approve there, never in this chat. Then run:\n${command}`,
  });
};

export const registerConnect = (
  parent: Command,
  connect: Connect,
  { accountOptions, mode }: { accountOptions: AccountOptions; mode: () => OutputMode },
) => {
  parent
    .command(`connect <${connect.argument}>`)
    .description(connect.description)
    .option(
      '--wait [seconds]',
      `Block until it is saved; fails after this many seconds (default: ${String(defaultWaitSeconds)})`,
    )
    .action(async (name: string, options: { wait?: string | true }) => {
      connect.checkName(name);
      const seconds = options.wait === undefined ? undefined : waitSeconds(options.wait);
      // Account and role first: a wrong server or a member must fail before the person is asked.
      const account = await loadAccount(accountOptions(), undefined, true);
      requireAdmin(account);
      const context = { account, name, mode: mode() };
      await (seconds === undefined
        ? offer(connect, context)
        : waitFor(connect, { ...context, seconds }));
    });
};
