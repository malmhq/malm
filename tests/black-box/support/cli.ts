/**
 * Runs the built `malm` CLI the way a user does and reads its `--json` envelope.
 * Black-box tests import nothing from `apps/` or `packages/`: shapes are Zod
 * schemas written here, and the only way in is the CLI binary.
 */
import { execFile, spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { z } from 'zod';

import { envelopeSchema } from './shapes.schema.ts';

export const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

const builtCli = join(repoRoot, 'apps/cli/dist/index.js');

/** The ambient settings that would point the CLI at another server or account. */
const ambientNames = new Set([
  'MALM_API_KEY',
  'MALM_API_ORIGIN',
  'MALM_COMPOSE_PROJECT',
  'MALM_HOME',
  'ANTHROPIC_API_KEY',
]);

export type Envelope = z.infer<typeof envelopeSchema>;

export type CliResult = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** Every `{"event":"progress",…}` line printed before the envelope. */
  readonly progress: readonly unknown[];
  readonly envelope: Envelope;
};

export type Account = {
  readonly home: string;
  /** The Compose project of this account's server; never the default one a developer may run. */
  readonly project: string;
  readonly origin: string;
  readonly apiKey: string | null;
};

const lines = (text: string) => text.split('\n').filter((line) => line.trim() !== '');

const parseJsonLine = (line: string | undefined): unknown => {
  try {
    return JSON.parse(line ?? '');
  } catch {
    return null;
  }
};

const readResult = (code: number, stdout: string, stderr: string): CliResult => {
  const all = lines(stdout);
  const envelope = envelopeSchema.safeParse(parseJsonLine(all.at(-1)));
  if (!envelope.success) {
    throw new Error(
      `The CLI printed no JSON envelope as its last line (exit ${String(code)}).\nstdout: ${stdout}\nstderr: ${stderr}`,
    );
  }
  return {
    code,
    stdout,
    stderr,
    progress: all.slice(0, -1).map(parseJsonLine),
    envelope: envelope.data,
  };
};

export type CliOptions = {
  readonly cwd?: string;
  readonly env?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  /** Run as in a terminal, without `--json`, for what only a person is shown. */
  readonly human?: boolean;
};

const invocation = (account: Account, args: readonly string[], options: CliOptions) => {
  const environment: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !ambientNames.has(name)),
  );
  Object.assign(
    environment,
    { MALM_HOME: account.home, MALM_COMPOSE_PROJECT: account.project },
    // The CLI prints for a person only on a terminal, which a test's pipes are not.
    options.human
      ? {
          NODE_OPTIONS:
            '--import=data:text/javascript,process.stdin.isTTY=true;process.stdout.isTTY=true',
        }
      : {},
    options.env,
  );
  if (account.apiKey !== null) {
    environment['MALM_API_KEY'] = account.apiKey;
  }
  const accountArguments =
    account.apiKey === null ? [] : ['--api-origin', account.origin, '--allow-loopback-http'];
  return {
    argv: [
      process.env['MALM_BIN'] ?? builtCli,
      ...(options.human ? [] : ['--json']),
      ...accountArguments,
      ...args,
    ],
    // Never the checkout by default: the CLI keeps receipts beside its working directory.
    cwd: options.cwd ?? account.home,
    env: environment,
  };
};

/** The CLI's raw output, for a command whose stdout is not one envelope. */
export const malmRaw = (
  account: Account,
  args: readonly string[],
  options: CliOptions = {},
): Promise<{ code: number; stdout: string; stderr: string }> => {
  const { argv, cwd, env } = invocation(account, args, options);
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      argv,
      {
        cwd,
        env,
        encoding: 'utf8',
        timeout: options.timeoutMs ?? 120_000,
        maxBuffer: 64 * 1024 * 1024,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (error, stdout, stderr) => {
        if (error?.killed === true) {
          reject(
            new Error(
              `malm ${args.join(' ')} was stopped after its time limit.\nstdout: ${stdout}`,
            ),
          );
          return;
        }
        resolve({
          code: typeof error?.code === 'number' ? error.code : Number(error !== null),
          stdout,
          stderr,
        });
      },
    );
  });
};

/** Run the CLI with `--json`. A non-zero exit is a result to assert, never a throw. */
export const malm = async (
  account: Account,
  args: readonly string[],
  options: CliOptions = {},
): Promise<CliResult> => {
  const { code, stdout, stderr } = await malmRaw(account, args, options);
  return readResult(code, stdout, stderr);
};

/**
 * Start the CLI in its own process group and return at once, so a test can
 * interrupt it as a closed terminal would. `finished` is the result when it ends.
 */
export const startMalm = (account: Account, args: readonly string[], options: CliOptions = {}) => {
  const { argv, cwd, env } = invocation(account, args, options);
  const child = spawn(process.execPath, argv, { cwd, env, detached: true });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  const ended = new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      resolve(code);
    });
  });
  return {
    /** SIGKILL the CLI and everything it started, such as `docker compose`. */
    kill: () => {
      try {
        if (child.pid !== undefined) {
          process.kill(-child.pid, 'SIGKILL');
        }
      } catch {
        // The group already ended; there is nothing left to stop.
      }
    },
    /** Ctrl-C: SIGINT to the CLI alone, as a terminal sends it to the foreground process. */
    interrupt: () => child.kill('SIGINT'),
    /** What the CLI has printed so far. */
    output: () => stdout,
    finished: async () => {
      const code = await ended;
      return code === null ? null : readResult(code, stdout, stderr);
    },
  };
};

/** Run the CLI as `malm … | head -1` does: read the first output, then close the pipe. */
export const malmIntoClosedPipe = (
  account: Account,
  args: readonly string[],
  options: CliOptions = {},
): Promise<{ code: number | null; stderr: string }> => {
  const { argv, cwd, env } = invocation(account, args, options);
  const child = spawn(process.execPath, argv, { cwd, env, timeout: 30_000 });
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
  child.stdout.once('data', () => child.stdout.destroy());
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      resolve({ code, stderr });
    });
  });
};

/** The organization key `malm server up` wrote under the home. */
export const readApiKey = async (home: string) =>
  (await readFile(join(home, 'server', 'api-key'), 'utf8')).trim();

/** The `data` of a successful run, parsed as the schema a test reads. */
export const dataOf = <T extends z.ZodType>(schema: T, run: CliResult): z.infer<T> =>
  schema.parse(run.envelope.data);
