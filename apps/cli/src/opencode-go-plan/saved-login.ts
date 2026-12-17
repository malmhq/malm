import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tryParseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import type { z } from 'zod';
import { CliError, cliErrors } from '../errors.ts';
import { writeFileAtomic } from '../files.ts';
import { malmHome } from '../home.ts';
import { openLock } from '../server/state.ts';
import { singleLine } from './login.ts';
import { refreshAnswerSchema, savedLoginSchema, type SavedLogin } from './login.schema.ts';

/** A run needs this much access-token life left, or the login is refreshed first. */
export const opencodeGoLoginMinimumLifetimeMs = 30 * 60 * 1000;

/** OpenCode's own refresh request (2.6.0 packages/core/src/plugin/provider/opencode.ts), sent to its default server. */
const refreshUrl = 'https://opencode.ai/console/auth/device/token';
const refreshTimeoutMs = 30_000;
/** One refresh takes at most the 30 s timeout, so a waiter gives up a little after. */
const lockGiveUpMs = 35_000;

const directory = (): string => join(malmHome(), 'agents', 'opencode', 'default');
export const savedLoginPath = (): string => join(directory(), 'go-login.json');

const command = 'malm ai-providers add opencode-go-plan';

const loginMissing = (message: string) =>
  new CliError({
    code: 'OPENCODE_GO_PLAN_LOGIN_MISSING',
    message,
    hint: `Run ${command} in a terminal, then retry.`,
  });

const loginStale = (message: string) =>
  new CliError({
    code: 'OPENCODE_GO_PLAN_LOGIN_STALE',
    message,
    hint: `Run ${command} in a terminal to sign in again, then retry.`,
  });

const writeFailed = () =>
  new CliError({
    code: 'AI_PROVIDER_TOKEN_WRITE_FAILED',
    message: 'The OpenCode Go login could not be saved to the profile directory.',
    hint: 'Check that your MALM_HOME directory is writable by your user, then retry.',
  });

/** The refresh already spent the old refresh token, so a plain retry cannot work. */
const writeFailedAfterRefresh = () =>
  new CliError({
    code: 'AI_PROVIDER_TOKEN_WRITE_FAILED',
    message: 'The OpenCode Go login was refreshed but could not be saved to the profile directory.',
    hint: `Make your MALM_HOME directory writable by your user, then run ${command} again.`,
  });

const busy = () =>
  new CliError({
    code: 'OPENCODE_GO_PLAN_LOGIN_BUSY',
    message: 'Another Malm command has held the OpenCode Go login for over 35 seconds.',
    hint: 'Wait for it to finish, then retry.',
  });

const openLoginLock = async () => {
  try {
    await mkdir(directory(), { recursive: true, mode: 0o700 });
    return await openLock(join(directory(), 'go-login.lock'));
  } catch {
    throw writeFailed();
  }
};

/** Wait for the lock; an aborted `signal` stops the wait and throws its reason. */
const acquire = async (lock: { acquire(): boolean }, signal: AbortSignal | undefined) => {
  const deadline = Date.now() + lockGiveUpMs;
  const tryAcquire = (): boolean => {
    try {
      return lock.acquire();
    } catch {
      throw writeFailed();
    }
  };
  while (!tryAcquire()) {
    signal?.throwIfAborted();
    if (Date.now() > deadline) {
      throw busy();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  signal?.throwIfAborted();
};

/** Held by every writer of the saved login, so a slow refresh never overwrites a newly added login. */
const withLock = async <T>(action: () => Promise<T>, signal?: AbortSignal): Promise<T> => {
  const lock = await openLoginLock();
  try {
    await acquire(lock, signal);
    return await action();
  } finally {
    lock.close();
  }
};

const write = async (login: SavedLogin, failure: () => CliError): Promise<void> => {
  try {
    await writeFileAtomic(savedLoginPath(), JSON.stringify(login));
  } catch {
    throw failure();
  }
};

/** Replace the saved login with a new sign-in; an aborted `signal` stops the wait for the lock. */
export const saveOpencodeGoLogin = (login: SavedLogin, signal?: AbortSignal): Promise<void> =>
  withLock(() => write(login, writeFailed), signal);

const read = async (): Promise<SavedLogin> => {
  let text: string;
  try {
    text = await readFile(savedLoginPath(), 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      throw loginMissing('No OpenCode Go login is saved on this machine.');
    }
    throw cliErrors.planLoginUnreadable(savedLoginPath(), errorCode(error));
  }
  const parsed = savedLoginSchema.safeParse(tryParseJson(text));
  if (!parsed.success) {
    throw loginMissing('The saved OpenCode Go login is unreadable.');
  }
  return parsed.data;
};

/** The staged file: line 1 is the credential; line 2, when the login names a workspace, its id. */
const staged = (login: SavedLogin): string =>
  login.kind === 'key'
    ? login.key
    : login.workspace
      ? `${login.access}\n${login.workspace}`
      : login.access;

type SignIn = Extract<SavedLogin, { kind: 'sign-in' }>;

/** True when the sign-in's access token still has 30 minutes. */
const fresh = (login: SignIn, now: number): boolean =>
  login.expires_at - now >= opencodeGoLoginMinimumLifetimeMs;

type RefreshAnswer = z.infer<typeof refreshAnswerSchema>;

/** Ask opencode.ai to trade the refresh token; never puts a token or the answer in an error. */
const requestRefresh = async (login: SignIn): Promise<RefreshAnswer | undefined> => {
  let response: Response;
  try {
    response = await fetch(refreshUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'refresh_token',
        refresh_token: login.refresh,
        client_id: 'opencode-cli',
      }),
      signal: AbortSignal.timeout(refreshTimeoutMs),
      redirect: 'error',
    });
  } catch {
    throw loginStale('Malm could not reach opencode.ai to refresh the OpenCode Go login.');
  }
  if (!response.ok) {
    throw loginStale(
      `opencode.ai refused to refresh the OpenCode Go login (HTTP ${String(response.status)}).`,
    );
  }
  return refreshAnswerSchema.safeParse(await response.json().catch(() => undefined)).data;
};

/** The sign-in the refresh answer describes; the workspace stays when the answer names none. */
const renewedSignIn = (login: SignIn, answer: RefreshAnswer | undefined, now: number): SignIn => {
  const workspace = answer?.org_id || login.workspace;
  if (!answer || ![answer.access_token, answer.refresh_token, workspace ?? ''].every(singleLine)) {
    throw loginStale('opencode.ai answered the refresh with something Malm could not read.');
  }
  return {
    kind: 'sign-in',
    access: answer.access_token,
    refresh: answer.refresh_token,
    expires_at: now + answer.expires_in * 1000,
    workspace: workspace || null,
  };
};

/**
 * The login delivered into a trial: a Go key as is, or the access token of the saved
 * sign-in, refreshed first when under 30 minutes are left. Only the access token leaves
 * this function; the refresh token stays in the saved file.
 */
export const readOpencodeGoLogin = async (): Promise<string> => {
  const login = await read();
  if (login.kind === 'key' || fresh(login, Date.now())) {
    return staged(login);
  }
  return withLock(async () => {
    // The lock wait can be long, so the time is taken now, with the lock held.
    const now = Date.now();
    const current = await read();
    if (current.kind === 'key' || fresh(current, now)) {
      return staged(current);
    }
    // A refreshed token is used even when it lives under 30 minutes.
    const renewed = renewedSignIn(current, await requestRefresh(current), now);
    await write(renewed, writeFailedAfterRefresh);
    return staged(renewed);
  });
};
