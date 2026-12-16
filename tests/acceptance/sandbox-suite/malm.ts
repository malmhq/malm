/**
 * Thin wrapper over the built `malm` CLI: one command at a time, each outcome
 * logged to the run directory. Secrets reach a child only through its
 * environment and are never written to a log or an argument.
 */
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { isJsonObject, parseJson } from '@malm/contracts';

import {
  downloadResultSchema,
  executeResultSchema,
  resultsAnalysisSchema,
  failureEnvelopeSchema,
  setupResultSchema,
  statusResultSchema,
  watchResultSchema,
} from './suite.schema.ts';
import {
  localOrigin,
  modelProviderKeyEnv,
  planLoginEnv,
  suiteKeyNames,
  suitePort,
} from './suite.ts';

export type MalmLoop = {
  readonly binary: string;
  readonly home: string;
  readonly apiKey: string;
  readonly repoRoot: string;
  readonly runDirectory: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
};

export type TrialIds = {
  readonly evaluation: string;
  readonly execution: string;
};

export type CommandOutcome = {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** Why the binary could not start, such as ENOENT for a wrong MALM_BIN. */
  readonly spawnError: string | null;
};

type CommandOptions = {
  readonly cwd: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
};

export const runProcess = (file: string, args: readonly string[], options: CommandOptions) =>
  new Promise<CommandOutcome>((resolve) => {
    if (options.signal?.aborted === true) {
      resolve({ code: 130, stdout: '', stderr: '', spawnError: 'interrupted' });
      return;
    }
    execFile(
      file,
      [...args],
      {
        cwd: options.cwd,
        env: options.environment,
        encoding: 'utf8',
        timeout: options.timeoutMs ?? 0,
        maxBuffer: 64 * 1024 * 1024,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (error, stdout, stderr) => {
        if (error === null) {
          resolve({ code: 0, stdout, stderr, spawnError: null });
          return;
        }
        const code = typeof error.code === 'number' ? error.code : 1;
        const spawnError = typeof error.code === 'number' ? null : error.message;
        resolve({ code, stdout, stderr, spawnError });
      },
    );
  });

/** A copy of this process's environment with every suite key removed. */
export const baseEnvironment = (
  home: string,
  extra: NodeJS.ProcessEnv = {},
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv => {
  // The suite's key names, the alias it maps for the provider, and the
  // ambient account settings that would point the CLI at another server.
  const removed = new Set([
    ...suiteKeyNames,
    'ANTHROPIC_API_KEY',
    planLoginEnv,
    'CLAUDE_CODE_OAUTH_TOKEN',
    'MALM_API_KEY',
    'MALM_API_ORIGIN',
  ]);
  const environment = Object.fromEntries(
    Object.entries(source).filter(([name]) => !removed.has(name)),
  );
  return { ...environment, MALM_HOME: home, ...extra };
};

const logName = (label: string) => label.replaceAll(/[^a-z0-9-]/gu, '-');
let commandCount = 0;

type OutcomeLog = {
  readonly label: string;
  readonly outcome: CommandOutcome;
};

const withoutAdminPassword = (text: string) =>
  text.replaceAll(/^Admin password:.*$/gmu, 'Admin password: [redacted]');

const recordOutcome = async (directory: string, log: OutcomeLog): Promise<CommandOutcome> => {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const body = [
    `# ${log.label}`,
    `exit: ${String(log.outcome.code)}`,
    ...(log.outcome.spawnError === null ? [] : ['## spawn error', log.outcome.spawnError]),
    '## stdout',
    withoutAdminPassword(log.outcome.stdout),
    '## stderr',
    withoutAdminPassword(log.outcome.stderr),
    '',
  ].join('\n');
  await writeFile(join(directory, `${logName(log.label)}.log`), body, { mode: 0o600 });
  return log.outcome;
};

export type MalmRequest = {
  readonly label: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly useApiKey: boolean;
  readonly environment?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
};

const logsOf = (loop: MalmLoop) => join(loop.runDirectory, 'logs');

const malmCommand = async (loop: MalmLoop, request: MalmRequest): Promise<CommandOutcome> => {
  const environment = baseEnvironment(loop.home, {
    ...(request.useApiKey ? { MALM_API_KEY: loop.apiKey } : {}),
    ...(request.environment ?? {}),
  });
  const outcome = await runProcess(loop.binary, request.args, {
    cwd: request.cwd,
    environment,
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    ...(loop.signal === undefined ? {} : { signal: loop.signal }),
  });
  commandCount += 1;
  return recordOutcome(logsOf(loop), {
    label: `${request.label}-${String(commandCount).padStart(3, '0')}`,
    outcome,
  });
};

const failureDetail = (stdout: string, code: number): string => {
  try {
    const parsed = failureEnvelopeSchema.safeParse(parseJson(stdout));
    if (parsed.success) {
      const { code: failureCode, message, hint } = parsed.data.error;
      return `${failureCode}: ${message}${hint === undefined ? '' : ` Hint: ${hint}`}`;
    }
  } catch {
    return `exit ${String(code)}`;
  }
  return `exit ${String(code)}`;
};

const describeFailure = (outcome: CommandOutcome): string =>
  outcome.spawnError ?? failureDetail(outcome.stdout, outcome.code);

const requireSuccess = (label: string, outcome: CommandOutcome): unknown => {
  if (outcome.code !== 0) {
    throw new Error(`${label} failed (${describeFailure(outcome)}). See the run logs.`);
  }
  const value = parseJson(outcome.stdout);
  if (!isJsonObject(value)) {
    throw new Error(`${label} returned no JSON result. See the run logs.`);
  }
  return value;
};

const accountArguments = (): readonly string[] => [
  '--api-origin',
  localOrigin,
  '--allow-loopback-http',
  '--json',
];

export const readApiKey = async (home: string): Promise<string> => {
  const key = (await readFile(join(home, 'server', 'api-key'), 'utf8')).trim();
  if (key === '') {
    throw new Error('The local server wrote no organization API key; see the server-up log.');
  }
  return key;
};

export const startServer = async (loop: MalmLoop): Promise<void> => {
  const outcome = await malmCommand(loop, {
    label: 'server-up',
    args: ['--json', 'server', 'up', '--port', suitePort],
    cwd: loop.repoRoot,
    useApiKey: false,
  });
  if (outcome.code !== 0) {
    throw new Error(`malm server up failed (${describeFailure(outcome)}). See the run logs.`);
  }
};

export const stopServer = async (loop: MalmLoop): Promise<number> => {
  const outcome = await recordOutcome(logsOf(loop), {
    label: 'server-down',
    outcome: await runProcess(loop.binary, ['server', 'down'], {
      cwd: loop.repoRoot,
      environment: baseEnvironment(loop.home),
    }),
  });
  return outcome.code;
};

export const addModelProvider = async (loop: MalmLoop, key: string): Promise<void> => {
  const outcome = await malmCommand(loop, {
    label: 'model-secret-add',
    args: [
      ...accountArguments(),
      'secrets',
      'add',
      'anthropic',
      '--use',
      'model',
      '--from-env',
      modelProviderKeyEnv,
    ],
    cwd: loop.runDirectory,
    useApiKey: true,
    environment: { [modelProviderKeyEnv]: key },
  });
  if (outcome.code !== 0) {
    throw new Error(`malm secrets add anthropic --use model failed (${describeFailure(outcome)}).`);
  }
};

/** Save the Claude plan login as the model credential; the token travels in the command's environment only. */
export const addPlanLogin = async (loop: MalmLoop, token: string): Promise<void> => {
  const outcome = await malmCommand(loop, {
    label: 'plan-login-add',
    args: [...accountArguments(), 'ai-providers', 'add', 'claude-plan', '--from-env', planLoginEnv],
    cwd: loop.runDirectory,
    useApiKey: true,
    environment: { [planLoginEnv]: token },
  });
  if (outcome.code !== 0) {
    throw new Error(`malm ai-providers add claude-plan failed (${describeFailure(outcome)}).`);
  }
};

/** Choose the sandbox the checks observe, so a run never relies on the server default. */
export const useSandbox = async (
  loop: MalmLoop,
  provider: string,
  secret: string | null = null,
): Promise<void> => {
  const outcome = await malmCommand(loop, {
    label: `sandboxes-use-${provider}`,
    args: [
      ...accountArguments(),
      'sandboxes',
      'use',
      provider,
      ...(secret === null ? [] : ['--secret', secret]),
    ],
    cwd: loop.repoRoot,
    useApiKey: true,
  });
  if (outcome.code !== 0) {
    throw new Error(`malm sandboxes use ${provider} failed (${describeFailure(outcome)}).`);
  }
};

/** The one variable that carries a multi-variable secret's JSON into the command; never an argument. */
const sandboxSecretEnv = 'MALM_SUITE_SANDBOX_SECRET';

/**
 * Store the provider's variables as a sandbox secret: the plain value for one
 * variable, a JSON object of variable to value for several. The value reaches
 * the command only through its environment and is never an argument or a log line.
 */
export const addSandboxSecret = async (
  loop: MalmLoop,
  secret: { readonly name: string; readonly variables: Readonly<Record<string, string>> },
): Promise<void> => {
  const entries = Object.entries(secret.variables);
  const [single] = entries;
  const input =
    entries.length === 1 && single !== undefined
      ? { keyEnv: single[0], value: single[1] }
      : { keyEnv: sandboxSecretEnv, value: JSON.stringify(secret.variables) };
  const outcome = await malmCommand(loop, {
    label: `sandbox-secret-${secret.name}`,
    args: [
      ...accountArguments(),
      'secrets',
      'add',
      secret.name,
      '--use',
      'sandbox',
      '--from-env',
      input.keyEnv,
    ],
    cwd: loop.runDirectory,
    useApiKey: true,
    environment: { [input.keyEnv]: input.value },
  });
  if (outcome.code !== 0) {
    throw new Error(
      `malm secrets add ${secret.name} --use sandbox failed (${describeFailure(outcome)}).`,
    );
  }
};

export const setupEvaluation = async (loop: MalmLoop, directory: string): Promise<string> => {
  const outcome = await malmCommand(loop, {
    label: `eval-setup-${basename(directory)}`,
    args: [...accountArguments(), 'eval', 'setup', '--config', './eval.json'],
    cwd: directory,
    useApiKey: true,
  });
  return setupResultSchema.parse(requireSuccess('eval setup', outcome)).data.evaluation_id;
};

export const executeEvaluation = async (loop: MalmLoop, evaluation: string): Promise<string> => {
  // Keep the submission receipt with the run so an uncertain execute can be resumed.
  const receiptDirectory = join(loop.runDirectory, 'receipts');
  await mkdir(receiptDirectory, { recursive: true, mode: 0o700 });
  const receipt = join(receiptDirectory, `execute-${String(Date.now())}.json`);
  const outcome = await malmCommand(loop, {
    label: 'eval-execute',
    args: [
      ...accountArguments(),
      'eval',
      'execute',
      '--evaluation',
      evaluation,
      '--receipt',
      receipt,
    ],
    cwd: loop.repoRoot,
    useApiKey: true,
  });
  return executeResultSchema.parse(requireSuccess('eval execute', outcome)).data.execution
    .execution_id;
};

const executionArguments = (trial: TrialIds): readonly string[] => [
  '--evaluation',
  trial.evaluation,
  '--execution',
  trial.execution,
];

export const executionStatus = async (loop: MalmLoop, trial: TrialIds): Promise<string> => {
  const outcome = await malmCommand(loop, {
    label: 'execution-status',
    args: [...accountArguments(), 'execution', 'show', trial.execution],
    cwd: loop.repoRoot,
    useApiKey: true,
    timeoutMs: 120_000,
  });
  return statusResultSchema.parse(requireSuccess('execution show', outcome)).data.status;
};

export const cancelExecution = async (loop: MalmLoop, trial: TrialIds): Promise<void> => {
  const outcome = await malmCommand(loop, {
    label: 'execution-cancel',
    args: [...accountArguments(), 'execution', 'cancel', trial.execution],
    cwd: loop.repoRoot,
    useApiKey: true,
  });
  requireSuccess('execution cancel', outcome);
};

/**
 * The blocking watch waits for cleanup receipts, so results are readable when it
 * returns. It returns the `resource_release` the watch ended with, or null when
 * the watch printed no envelope.
 */
export const waitForSettled = async (loop: MalmLoop, trial: TrialIds): Promise<string | null> => {
  const outcome = await malmCommand(loop, {
    label: 'execution-settle',
    args: [
      ...accountArguments(),
      'execution',
      'show',
      trial.execution,
      '--watch',
      '--interval',
      '5',
      '--timeout',
      String(Math.ceil(loop.timeoutMs / 1000)),
    ],
    cwd: loop.repoRoot,
    useApiKey: true,
    timeoutMs: loop.timeoutMs + 60_000,
  });
  try {
    const last = outcome.stdout.trim().split('\n').at(-1) ?? '';
    return watchResultSchema.parse(parseJson(last)).data.observation.resource_release;
  } catch {
    return null;
  }
};

export type ResultsOutcome = {
  /** 0 every check passed, 2 a check failed, 3 incomplete; anything else is a failed call. */
  readonly code: number;
  readonly failure: string | null;
};

/** A failed check exits 2 with a successful result envelope; a usage or API failure does not. */
export const readResultsOutcome = (stdout: string, code: number): ResultsOutcome => {
  let success = false;
  try {
    const value = parseJson(stdout);
    success = isJsonObject(value) && value['ok'] === true;
  } catch {
    // Not JSON: the command failed before printing a result.
  }
  const isCheckResult = success && (code === 0 || code === 2 || code === 3);
  return { code, failure: isCheckResult ? null : failureDetail(stdout, code) };
};

export const resultsCheck = async (loop: MalmLoop, trial: TrialIds): Promise<ResultsOutcome> => {
  const outcome = await malmCommand(loop, {
    label: 'execution-results',
    args: [...accountArguments(), 'execution', 'results', trial.execution, '--check'],
    cwd: loop.repoRoot,
    useApiKey: true,
  });
  return readResultsOutcome(outcome.stdout, outcome.code);
};

export const downloadEvidence = async (
  loop: MalmLoop,
  trial: TrialIds,
  output: string,
): Promise<{ readonly files: number }> => {
  const outcome = await malmCommand(loop, {
    label: 'execution-download',
    args: [
      ...accountArguments(),
      'execution',
      'download',
      ...executionArguments(trial),
      '--output',
      output,
    ],
    cwd: loop.repoRoot,
    useApiKey: true,
  });
  const result = downloadResultSchema.parse(requireSuccess('execution download', outcome));
  return { files: result.data.files };
};

/** The analysis state `execution results` reports, polled until it is final or the deadline passes. */
export const waitForAnalysis = async (loop: MalmLoop, trial: TrialIds): Promise<string> => {
  const deadline = Date.now() + loop.timeoutMs;
  for (;;) {
    const outcome = await malmCommand(loop, {
      label: 'execution-analysis',
      args: [...accountArguments(), 'execution', 'results', trial.execution],
      cwd: loop.repoRoot,
      useApiKey: true,
    });
    const state =
      resultsAnalysisSchema.parse(requireSuccess('execution results', outcome)).data.analysis
        ?.state ?? 'none';
    if (state === 'completed' || state === 'failed' || Date.now() >= deadline) {
      return state;
    }
    await new Promise((resolve) => setTimeout(resolve, 5_000));
  }
};
