/**
 * Runs the built `malm` CLI the way a user does and reads its `--json` envelope.
 * Black-box tests import nothing from `apps/` or `packages/`: shapes are Zod
 * schemas written here, and the only way in is the CLI binary.
 */
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { z } from 'zod';

import { envelopeSchema } from './shapes.schema.ts';

export const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));

const builtCli = join(repoRoot, 'apps/cli/dist/index.js');

/** The ambient settings that would point the CLI at another server or account. */
const ambientNames = new Set(['MALM_API_KEY', 'MALM_API_ORIGIN', 'MALM_HOME', 'ANTHROPIC_API_KEY']);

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
};

/** Run the CLI with `--json`. A non-zero exit is a result to assert, never a throw. */
export const malm = (
  account: Account,
  args: readonly string[],
  options: CliOptions = {},
): Promise<CliResult> => {
  const environment: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !ambientNames.has(name)),
  );
  Object.assign(environment, { MALM_HOME: account.home }, options.env);
  if (account.apiKey !== null) {
    environment['MALM_API_KEY'] = account.apiKey;
  }
  const accountArguments =
    account.apiKey === null ? [] : ['--api-origin', account.origin, '--allow-loopback-http'];
  return new Promise((resolve, reject) => {
    execFile(
      process.execPath,
      [process.env['MALM_BIN'] ?? builtCli, '--json', ...accountArguments, ...args],
      {
        // Never the checkout: the CLI keeps receipts beside its working directory.
        cwd: options.cwd ?? account.home,
        env: environment,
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
        try {
          const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
          resolve(readResult(code, stdout, stderr));
        } catch (problem) {
          reject(problem instanceof Error ? problem : new Error(String(problem)));
        }
      },
    );
  });
};

/** The organization key `malm server up` wrote under the home. */
export const readApiKey = async (home: string) =>
  (await readFile(join(home, 'server', 'api-key'), 'utf8')).trim();

/** The `data` of a successful run, parsed as the schema a test reads. */
export const dataOf = <T extends z.ZodType>(schema: T, run: CliResult): z.infer<T> =>
  schema.parse(run.envelope.data);
