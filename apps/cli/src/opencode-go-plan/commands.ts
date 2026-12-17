import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Command } from 'commander';
import { errorCode } from '@malm/os-compat';
import { CliError } from '../errors.ts';
import { printResult, type OutputMode } from '../presentation.ts';
import { runProcess } from '../server/process.ts';
import { opencodeDataDirectory, opencodeDatabasePath, readOpencodeLoginFolder } from './login.ts';
import type { SavedLogin } from './login.schema.ts';
import { saveOpencodeGoLogin } from './saved-login.ts';

const command = 'malm ai-providers add opencode-go-plan';
const stopSignals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;

const opencodeMissing = () =>
  new CliError({
    code: 'OPENCODE_CLI_MISSING',
    message: 'OpenCode is not installed on this machine, or is not on PATH.',
    hint: `Install OpenCode (https://opencode.ai/docs/), then run ${command} again.`,
  });

const cancelled = () =>
  new CliError({
    code: 'LOGIN_CANCELLED',
    message: 'The OpenCode sign-in was cancelled, so nothing was saved.',
    hint: `Run ${command} again when you are ready.`,
    exitCode: 130,
  });

const needsTerminal = () =>
  new CliError({
    code: 'INTERACTIVE_REQUIRED',
    message: 'The OpenCode sign-in needs an interactive terminal.',
    hint: `Run ${command} in a terminal.`,
  });

/**
 * OpenCode reads its data, config, state and cache from these variables, and many
 * OPENCODE_* ones. Drop the inherited OPENCODE_* ones and point the rest into `folder`,
 * so the user's own login is never read or touched. OPENCODE_TEST_HOME moves its home
 * lookups there too (HOME itself stays) and OPENCODE_DISABLE_PROJECT_CONFIG stops project
 * config and plugins loading; the cwd is `folder` as well.
 */
const isolatedEnvironment = (folder: string): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('OPENCODE_')),
  ),
  XDG_DATA_HOME: join(folder, 'data'),
  XDG_CONFIG_HOME: join(folder, 'config'),
  XDG_STATE_HOME: join(folder, 'state'),
  XDG_CACHE_HOME: join(folder, 'cache'),
  OPENCODE_DB: opencodeDatabasePath(folder),
  OPENCODE_TEST_HOME: folder,
  OPENCODE_DISABLE_PROJECT_CONFIG: '1',
});

/** OpenCode 1.x prints a bare `1.19.4`, 2.x `opencode v2.2.7`. */
const signInArgv = (version: string): string[] =>
  /^\D*1\./u.test(version.trim())
    ? ['opencode', 'auth', 'login', '--provider', 'opencode-go']
    : // 2.x starts a background service unless --standalone, and it would outlive the sign-in.
      ['opencode', '--standalone', 'auth', 'login', 'opencode', '--method', 'device'];

/** The one controller of a run: a stop signal aborts it with the cancellation error as the reason. */
type Running = { controller: AbortController; child?: ChildProcess };

const signIn = (argv: string[], folder: string, running: Running): Promise<number> =>
  new Promise((resolve, reject) => {
    const [file = '', ...args] = argv;
    // stdout is fd 2, so stdout carries only Malm's envelope.
    const child = spawn(file, args, {
      cwd: folder,
      env: isolatedEnvironment(folder),
      stdio: ['inherit', 2, 'inherit'],
    });
    running.child = child;
    child.once('error', (error) => {
      reject(errorCode(error) === 'ENOENT' ? opencodeMissing() : error);
    });
    child.once('close', (code) => {
      resolve(code ?? 1);
    });
  });

const opencodeVersion = async (folder: string, signal: AbortSignal): Promise<string> => {
  try {
    return (
      await runProcess(['opencode', '--version'], {
        cwd: folder,
        env: isolatedEnvironment(folder),
        signal,
      })
    ).stdout;
  } catch (error) {
    throw errorCode(error) === 'ENOENT' ? opencodeMissing() : error;
  }
};

/** Aborts the run on a stop signal and forwards it to OpenCode; returns the way to stop listening. */
const stopOnSignals = (running: Running): (() => void) => {
  const listeners = stopSignals.map((signal) => {
    const listener = () => {
      running.controller.abort(cancelled());
      running.child?.kill(signal);
    };
    process.on(signal, listener);
    return [signal, listener] as const;
  });
  return () => {
    for (const [signal, listener] of listeners) {
      process.removeListener(signal, listener);
    }
  };
};

/** Sign in inside `folder` and save the login; every step stops at an abort before the login is written. */
const signInAndSave = async (folder: string, running: Running): Promise<SavedLogin> => {
  const { signal } = running.controller;
  await mkdir(opencodeDataDirectory(folder), { recursive: true });
  const version = await opencodeVersion(folder, signal);
  signal.throwIfAborted();
  const code = await signIn(signInArgv(version), folder, running);
  signal.throwIfAborted();
  if (code !== 0) {
    throw new CliError({
      code: 'OPENCODE_SIGN_IN_FAILED',
      message: `The OpenCode sign-in was cancelled or failed (exit code ${String(code)}), so nothing was saved.`,
      hint: `Run ${command} again.`,
    });
  }
  const login = await readOpencodeLoginFolder(folder);
  signal.throwIfAborted();
  await saveOpencodeGoLogin(login, signal);
  return login;
};

export const addOpencodeGoPlan = async () => {
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw needsTerminal();
  }
  const running: Running = { controller: new AbortController() };
  const stopListening = stopOnSignals(running);
  let folder: string | undefined;
  try {
    folder = await mkdtemp(join(tmpdir(), 'malm-opencode-'));
    return await signInAndSave(folder, running);
  } catch (error) {
    // A stop signal explains any failure after it, such as a killed OpenCode.
    running.controller.signal.throwIfAborted();
    throw error;
  } finally {
    if (folder !== undefined) {
      await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    stopListening();
  }
};

export const registerOpencodeGoPlanCommand = (add: Command, mode: () => OutputMode): void => {
  add
    .command('opencode-go-plan')
    .description(
      'Sign in to OpenCode for the OpenCode Go plan and save the login on this machine. Malm keeps its own login, separate from your OpenCode login, and refreshes it; running this again replaces it. Needs an interactive terminal and OpenCode installed; OpenCode 1.x asks for a Go API key from the OpenCode console instead of a browser sign-in. An eval uses it only when an opencode-go/... OpenCode agent in eval.json sets auth {"kind": "opencode-go-plan"}',
    )
    .action(async () => {
      const login = await addOpencodeGoPlan();
      const data = {
        plan: 'opencode-go-plan',
        workspace: login.kind === 'sign-in' ? login.workspace : null,
        expires_at: login.kind === 'sign-in' ? new Date(login.expires_at).toISOString() : null,
        minutes_left:
          login.kind === 'sign-in'
            ? Math.max(0, Math.floor((login.expires_at - Date.now()) / 60_000))
            : null,
      };
      printResult(data, mode(), {
        title: 'OpenCode Go plan signed in',
        fields: [
          ['Workspace', data.workspace ?? 'none'],
          [
            'Time left',
            data.minutes_left === null ? 'no expiry' : `${String(data.minutes_left)} minutes`,
          ],
        ],
        next: 'Set "auth": {"kind": "opencode-go-plan"} on an opencode-go/... OpenCode agent in eval.json, run malm eval setup again to upload it, then run malm eval execute --evaluation <id>.',
      });
    });
};
