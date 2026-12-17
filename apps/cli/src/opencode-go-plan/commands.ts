import { spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { errorCode } from '@malm/os-compat';
import { CliError } from '../errors.ts';
import { runProcess } from '../server/process.ts';
import { opencodeDataDirectory, opencodeDatabasePath, readOpencodeLoginFolder } from './login.ts';
import { opencodeGoPlanValue } from '@malm/eval-contracts';
import type { SavedLogin } from './login.schema.ts';

const command = 'malm ai-providers add opencode-go-plan';
const stopSignals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const;
const signInAttempts = 5;
const quickFailureMs = 8000;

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

export const needsTerminal = () =>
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

/** Sign in inside `folder` and read the login; every step stops at an abort before it is returned. */
const signInAndRead = async (folder: string, running: Running): Promise<SavedLogin> => {
  const { signal } = running.controller;
  await mkdir(opencodeDataDirectory(folder), { recursive: true });
  const version = await opencodeVersion(folder, signal);
  signal.throwIfAborted();
  let code = 1;
  for (let attempt = 1; attempt <= signInAttempts; attempt += 1) {
    const started = Date.now();
    code = await signIn(signInArgv(version), folder, running);
    signal.throwIfAborted();
    // OpenCode 2.x sometimes starts before its browser sign-in is loaded and exits at once.
    if (code === 0 || Date.now() - started >= quickFailureMs) {
      break;
    }
  }
  if (code !== 0) {
    throw new CliError({
      code: 'OPENCODE_SIGN_IN_FAILED',
      message: `The OpenCode sign-in was cancelled or failed (exit code ${String(code)}), so nothing was saved.`,
      hint: `Run ${command} again.`,
    });
  }
  const login = await readOpencodeLoginFolder(folder);
  signal.throwIfAborted();
  return login;
};

/** The `opencode-go-plan` secret value from a fresh OpenCode sign-in; the refresh token is dropped. */
export const readOpencodeGoPlanValue = async (): Promise<string> => {
  const running: Running = { controller: new AbortController() };
  const stopListening = stopOnSignals(running);
  let folder: string | undefined;
  try {
    folder = await mkdtemp(join(tmpdir(), 'malm-opencode-'));
    const login = await signInAndRead(folder, running);
    return opencodeGoPlanValue(
      login.kind === 'key'
        ? { token: login.key, workspace: null }
        : { token: login.access, workspace: login.workspace },
    );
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
