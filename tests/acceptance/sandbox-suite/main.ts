/**
 * One command runs the shared sandbox checks against a chosen sandbox:
 *
 *   pnpm suite:sandbox --sandbox docker
 *
 * `--plan` prints the sandbox, the keys it will read and every check without
 * starting a server. A real run starts the local Compose server, writes the
 * shared Docker suite's checks, runs the canary evals, then stops the server.
 * Keys come from the environment or the repo `.env`, in the only names the
 * suite reads, and are never printed.
 */
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { executeChecks, prepareEvals, type Row } from './checks.ts';
import { resolveSuiteKeys, type SuiteKeys } from './env-file.ts';
import { loadSuiteEvals } from './evals.ts';
import {
  addModelProvider,
  addPlanLogin,
  addSandboxSecret,
  readApiKey,
  startServer,
  stopServer,
  useSandbox,
  type MalmLoop,
} from './malm.ts';
import { hasProbe, keyDigest, sandboxProbe } from './sandbox-probe.ts';
import {
  modelKeyEnv,
  parseSuiteArguments,
  planLines,
  planLoginKeyNote,
  providerSecretName,
  requiredKeyNames,
  selectSandbox,
  suiteChecks,
  usageText,
  verdictLabel,
  type Sandbox,
  type SuiteCheck,
  type SuiteOptions,
} from './suite.ts';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const canaryDirectory = join(repoRoot, 'tests', 'acceptance', 'canary', 'evals');

const writeOut = (message: string) => {
  process.stdout.write(`${message}\n`);
};
const writeError = (message: string) => {
  process.stderr.write(`${message}\n`);
};

const stamp = () => new Date().toISOString().replaceAll(/[:.]/gu, '-');

/** A build from this checkout wins over a stale `malm` on PATH. */
const suiteBinary = (): string =>
  process.env['MALM_BIN'] ??
  (existsSync(join(repoRoot, 'apps', 'cli', 'dist', 'index.js'))
    ? join(repoRoot, 'apps', 'cli', 'dist', 'index.js')
    : 'malm');

const createSuiteDirectory = async (parent: string | null): Promise<string> => {
  if (parent === null) {
    return mkdtemp(join(tmpdir(), 'malm-sandbox-suite-'));
  }
  const directory = join(resolve(parent), `suite-${stamp()}`);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  return directory;
};

const formatDuration = (elapsedMs: number): string => {
  const seconds = Math.round(elapsedMs / 1000);
  return `${String(Math.floor(seconds / 60))}m ${String(seconds % 60)}s`;
};

const printRows = (rows: readonly Row[]): void => {
  const labelWidth = Math.max(...rows.map((row) => row.check.label.length));
  const actualWidth = Math.max(...rows.map((row) => row.actual.length));
  writeOut(`${'CHECK'.padEnd(labelWidth)}  ${'ACTUAL'.padEnd(actualWidth)}  RESULT`);
  for (const row of rows) {
    writeOut(
      `${row.check.label.padEnd(labelWidth)}  ${row.actual.padEnd(actualWidth)}  ${verdictLabel(row.verdict)}`,
    );
  }
};

type SuiteRequest = {
  readonly options: SuiteOptions;
  readonly sandbox: Sandbox;
  readonly checks: readonly SuiteCheck[];
  /** The API key, or the plan token when `planLogin` is set; never printed. */
  readonly modelKey: string;
  readonly planLogin: boolean;
  /** The variables the chosen sandbox's profile names, by name; empty for Docker. */
  readonly credentials: Readonly<Record<string, string>>;
};

const readModelKey = (keys: SuiteKeys): string => {
  const key = keys[modelKeyEnv];
  if (key === undefined) {
    throw new Error(`${modelKeyEnv} is missing after preflight.`);
  }
  return key;
};

/** The plan token from a file only its owner can read; the value stays in memory. */
const readPlanLogin = async (path: string): Promise<string | null> => {
  const file = await stat(path).catch(() => null);
  if (file === null || !file.isFile() || (file.mode & 0o077) !== 0) {
    return null;
  }
  return (await readFile(path, 'utf8')).trim() || null;
};

const nextStep = (runDirectory: string, failed: boolean): string =>
  failed
    ? `Next: read the command logs in ${join(runDirectory, 'logs')} and the evidence in ${join(runDirectory, 'evidence')}, fix the named check, then rerun.`
    : 'Next: keep the run directory for reference, or remove it when done.';

const runSuite = async (request: SuiteRequest): Promise<number> => {
  // A project of its own, so this run's server never shares containers with another Malm server.
  process.env['MALM_COMPOSE_PROJECT'] = `malm-suite-${randomBytes(4).toString('hex')}`;
  const { options, sandbox, checks, modelKey, planLogin, credentials } = request;
  const loaded = await loadSuiteEvals(canaryDirectory, planLogin);
  const runDirectory = await createSuiteDirectory(options.output);
  const home = await mkdtemp(join(tmpdir(), 'malm-sandbox-suite-home-'));
  await chmod(home, 0o700);
  const teardownLoop: MalmLoop = {
    binary: suiteBinary(),
    home,
    apiKey: '',
    repoRoot,
    runDirectory,
    timeoutMs: options.timeoutSeconds * 1000,
  };
  // An interrupt aborts every child, and the check loop stops starting new work.
  const abort = new AbortController();
  const baseLoop: MalmLoop = { ...teardownLoop, signal: abort.signal };
  let cleaned: Promise<void> | null = null;
  const clean = () =>
    (cleaned ??= (async () => {
      writeOut('Stopping the local server...');
      const code = await stopServer(teardownLoop).catch(() => 1);
      if (code === 0 || !existsSync(join(home, 'server', 'state.json'))) {
        await rm(home, { recursive: true, force: true });
        return;
      }
      writeError(
        `The local server did not stop. Its state is in ${home}; retry with MALM_HOME=${home} ${teardownLoop.binary} server down.`,
      );
    })());
  let interrupts = 0;
  const interrupt = (code: number) => () => {
    interrupts += 1;
    if (interrupts > 1) {
      process.exit(code);
    }
    abort.abort();
    writeOut('Stopping the local server; press Ctrl-C again to exit immediately.');
    void clean().finally(() => process.exit(code));
  };
  process.on('SIGINT', interrupt(130));
  process.on('SIGTERM', interrupt(143));

  const startedAt = Date.now();
  try {
    writeOut(`Run directory ${runDirectory}`);
    writeOut('Starting the local server with Docker Compose; the first build takes a few minutes.');
    await startServer(baseLoop);
    const loop: MalmLoop = { ...baseLoop, apiKey: await readApiKey(home) };
    await (planLogin ? addPlanLogin(loop, modelKey) : addModelProvider(loop, modelKey));
    const secret = providerSecretName(sandbox);
    if (secret !== null) {
      await addSandboxSecret(loop, { name: secret, variables: credentials });
    }
    await useSandbox(loop, sandbox.name, secret);
    const evals = await prepareEvals(loaded, runDirectory);
    const rows = await executeChecks({
      loop,
      sandbox,
      probe: sandboxProbe(sandbox, {
        cwd: repoRoot,
        providerKey: Object.values(credentials)[0] ?? null,
      }),
      checks,
      evals,
      runDirectory,
      modelKeyDigest: keyDigest(modelKey),
      planLogin,
      startedExecutions: new Set(),
      passingRelease: { value: null },
      signal: abort.signal,
      notify: writeOut,
    });
    printRows(rows);
    const failed = rows.filter((row) => row.verdict === 'bad').length;
    writeOut(`Duration ${formatDuration(Date.now() - startedAt)}`);
    writeOut(`Evidence and logs ${runDirectory}`);
    if (planLogin) {
      writeOut(
        `Model key ${planLoginKeyNote}; it needs an API key, so it is neither pass nor fail.`,
      );
    }
    if (failed === 0) {
      writeOut('SANDBOX SUITE PASSED');
      writeOut(nextStep(runDirectory, false));
      return 0;
    }
    writeOut(`SANDBOX SUITE FAILED (${String(failed)} of ${String(rows.length)} checks)`);
    writeOut(nextStep(runDirectory, true));
    return 1;
  } catch (error) {
    if (!abort.signal.aborted) {
      throw error;
    }
    return 130;
  } finally {
    await clean();
  }
};

type ModelCredential =
  | { readonly ok: true; readonly modelKey: string; readonly planLogin: boolean }
  | { readonly ok: false; readonly message: string };

/** The model credential for a real run: the plan token from its file, or the API key. */
const modelCredential = async (
  options: SuiteOptions,
  keys: SuiteKeys,
): Promise<ModelCredential> => {
  if (options.planLoginFile === null) {
    return { ok: true, modelKey: readModelKey(keys), planLogin: false };
  }
  const token = await readPlanLogin(resolve(options.planLoginFile));
  return token === null
    ? {
        ok: false,
        message:
          '--plan-login-file must name a non-empty file only its owner can read (chmod 600). Its content is never printed.',
      }
    : { ok: true, modelKey: token, planLogin: true };
};

const printPlan = async (
  options: SuiteOptions,
  sandbox: Sandbox,
  keys: SuiteKeys,
): Promise<void> => {
  const planLogin = options.planLoginFile !== null;
  await loadSuiteEvals(canaryDirectory, planLogin);
  const present = requiredKeyNames(sandbox, planLogin).map((name) => ({
    name,
    present: keys[name] !== undefined,
  }));
  const lines = planLines(sandbox, suiteChecks(sandbox), [
    ...(options.planLoginFile === null
      ? []
      : [{ name: '--plan-login-file', present: existsSync(options.planLoginFile) }]),
    ...present,
  ]).map((line) =>
    planLogin && line.startsWith('Model key')
      ? `Model key      ${planLoginKeyNote} (a plan login pays for the models)`
      : line,
  );
  writeOut(lines.join('\n'));
};

const main = async (): Promise<number> => {
  const parsed = parseSuiteArguments(process.argv.slice(2));
  if (!parsed.ok) {
    writeError(parsed.message);
    return 2;
  }
  const options = parsed.options;
  if (options.help) {
    writeOut(usageText);
    return 0;
  }
  const selected = selectSandbox(options.sandbox);
  if (!selected.ok) {
    writeError(selected.message);
    return 2;
  }
  const sandbox = selected.sandbox;
  if (!hasProbe(sandbox)) {
    writeError(
      `The suite has no probe module for ${sandbox.name}, so it cannot list or inspect that provider's sandboxes.`,
    );
    return 2;
  }
  const keys = await resolveSuiteKeys(repoRoot, process.env);
  if (options.plan) {
    await printPlan(options, sandbox, keys);
    return 0;
  }
  const required = requiredKeyNames(sandbox, options.planLoginFile !== null);
  const missing = required.filter((name) => keys[name] === undefined);
  if (missing.length > 0) {
    writeError(
      `Missing ${missing.join(', ')}. Set the variable, or add it to ${join(repoRoot, '.env')}. Values are never printed.`,
    );
    return 2;
  }
  const model = await modelCredential(options, keys);
  if (!model.ok) {
    writeError(model.message);
    return 2;
  }
  return runSuite({
    options,
    sandbox,
    checks: suiteChecks(sandbox),
    modelKey: model.modelKey,
    planLogin: model.planLogin,
    credentials: Object.fromEntries(
      sandbox.credentials.flatMap(({ name }) => {
        const value = keys[name];
        return value === undefined ? [] : [[name, value]];
      }),
    ),
  });
};

const invoked = process.argv[1];
if (invoked !== undefined && resolve(invoked) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = await main();
  } catch (error) {
    writeError(error instanceof Error ? error.message : 'The sandbox suite failed.');
    process.exitCode = 1;
  }
}
