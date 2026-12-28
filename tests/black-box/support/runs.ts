/**
 * Evaluations and executions, driven only through the CLI: set an eval up from
 * a canary `eval.json`, execute it, watch it, read its verdict and download its
 * evidence. Each helper returns the CLI run so a test reads what a user sees.
 */
import { execFile } from 'node:child_process';
import { copyFile, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { dataOf, malm, repoRoot } from './cli.ts';
import { scratchDirectory } from './scratch.ts';
import type { Account, CliResult } from './cli.ts';
import {
  jsonObjectSchema,
  dryRunSchema,
  executeSchema,
  receiptSchema,
  rerunSchema,
  resultsSchema,
  setupSchema,
  oneScenarioSchema,
  showSchema,
} from './shapes.schema.ts';

const docker = promisify(execFile);
const canaryEvals = join(repoRoot, 'tests/acceptance/canary/evals');

export type Eval = { readonly id: string; readonly directory: string; readonly setup: CliResult };

/** Set up the `eval.json` in a directory (setup writes a lock file beside it). */
export const setupDirectory = async (
  account: Account,
  directory: string,
  inputs: readonly string[] = [],
): Promise<Eval> => {
  const setup = await malm(
    account,
    ['eval', 'setup', '--config', './eval.json', ...inputs.flatMap((input) => ['--input', input])],
    { cwd: directory },
  );
  if (!setup.envelope.ok) {
    throw new Error(`eval setup in ${directory} failed: ${setup.stdout}`);
  }
  return { id: dataOf(setupSchema, setup).evaluation_id, directory, setup };
};

/** Copy a canary eval into its own directory and set it up. */
export const setupCanary = async (account: Account, name: string): Promise<Eval> => {
  const directory = await scratchDirectory(`malm-black-box-${name}-`);
  await copyFile(join(canaryEvals, name, 'eval.json'), join(directory, 'eval.json'));
  return setupDirectory(account, directory);
};

/** A canary whose agent keeps running shell commands for about 15 minutes, so its trial outlives a server upgrade. */
export const setupLongCanary = async (account: Account): Promise<Eval> => {
  const directory = await scratchDirectory('malm-black-box-long-');
  const text = await readFile(join(canaryEvals, 'claude-cli-npm', 'eval.json'), 'utf8');
  // Each command ends before the agent's own two-minute limit on a shell command.
  const wait = 'fake-run: `timeout 90 tail -f /dev/null`';
  await writeFile(
    join(directory, 'eval.json'),
    text.replace('Run exactly', `${Array.from({ length: 10 }, () => wait).join(' ')} Run exactly`),
  );
  return setupDirectory(account, directory);
};

/** A canary with an expectation that reads as a credential, so no reviewer may be given it. */
export const setupHeldExpectationCanary = async (account: Account): Promise<Eval> => {
  const directory = await scratchDirectory('malm-black-box-held-');
  const text = await readFile(join(canaryEvals, 'claude-cli-npm', 'eval.json'), 'utf8');
  const held = '[{ "id": "held", "text": "The config sets password=hunter2." }]';
  await writeFile(
    join(directory, 'eval.json'),
    text.replace('"requirements":', `"expectations": ${held}, "requirements":`),
  );
  return setupDirectory(account, directory);
};

/** The CLI canary with one expectation, so its trial is reviewed. */
export const setupReviewedCanary = async (account: Account): Promise<Eval> => {
  const directory = await scratchDirectory('malm-black-box-reviewed-');
  const text = await readFile(join(canaryEvals, 'claude-cli-npm', 'eval.json'), 'utf8');
  const expectation = '[{ "id": "ran", "text": "The agent runs the command." }]';
  await writeFile(
    join(directory, 'eval.json'),
    text.replace('"requirements":', `"expectations": ${expectation}, "requirements":`),
  );
  return setupDirectory(account, directory);
};

/** A canary whose agent leaves more text files behind than the analyst can read. */
export const setupCrowdedCanary = async (account: Account): Promise<Eval> => {
  const directory = await scratchDirectory('malm-black-box-crowded-');
  const text = await readFile(join(canaryEvals, 'claude-cli-npm', 'eval.json'), 'utf8');
  const fill = 'fake-run: `mkdir out && for n in $(seq 1 520); do echo x > out/$n.txt; done`';
  await writeFile(join(directory, 'eval.json'), text.replace('Run exactly', `${fill} Run exactly`));
  return setupDirectory(account, directory);
};

/**
 * A canary whose agent leaves a real virtual environment, trimmed to stay under the file limits, and
 * two emoji files: the analyst's fixed-size cuts halve an emoji in one of them.
 */
export const setupVenvCanary = async (account: Account): Promise<Eval> => {
  const directory = await scratchDirectory('malm-black-box-venv-');
  const text = await readFile(join(canaryEvals, 'claude-cli-npm', 'eval.json'), 'utf8');
  const venv = "python3 -m venv .venv && find .venv -name '*.py*' ! -path '*rich*' -delete";
  const emoji = "e=$(printf '😀%.0s' $(seq 4000)); echo $e > a.txt; echo x$e > b.txt";
  const fill = `fake-run: \`${venv}\` fake-run: \`${emoji}\` fake-run: \`semver 1.2.3\``;
  // A function, so `$(` in the commands is not read as a replacement pattern.
  await writeFile(
    join(directory, 'eval.json'),
    text.replace('Run exactly', () => `${fill} Run exactly`),
  );
  return setupDirectory(account, directory);
};

/**
 * The CLI canary as two scenarios without a call limit: one agent runs `echo` then the product, the
 * other only `echo`.
 */
export const setupCallCountCanary = async (account: Account): Promise<Eval> => {
  const directory = await scratchDirectory('malm-black-box-calls-');
  const text = await readFile(join(canaryEvals, 'claude-cli-npm', 'eval.json'), 'utf8');
  const canary = oneScenarioSchema.parse(JSON.parse(text));
  const [scenario] = canary.scenarios;
  const scripted = (id: string, ...commands: string[]) => ({
    ...scenario,
    id,
    // The limit is the only requirement, so it alone decides the trial.
    requirements: [{ id: `${id}-budget`, kind: 'call-limit', max_calls: 3 }],
    prompt: commands.map((command) => `fake-run: \`${command}\``).join(' '),
  });
  const scenarios = [
    scripted('uses-product', 'echo start', 'semver 1.2.3'),
    scripted('ignores-product', 'echo 1.2.3'),
  ];
  await writeFile(join(directory, 'eval.json'), JSON.stringify({ ...canary, scenarios }));
  return setupDirectory(account, directory);
};

/** The passing CLI canary, testing another source. */
export const writeSourced = async (directory: string, source: object) => {
  const text = await readFile(join(canaryEvals, 'claude-cli-npm', 'eval.json'), 'utf8');
  await writeFile(
    join(directory, 'eval.json'),
    text.replace(/"source": \{[^}]*\}/u, `"source": ${JSON.stringify(source)}`),
  );
};

/**
 * A canary `eval.json` written with seven-space indentation and no final newline:
 * valid, but not what `malm format` writes. Returns the file's exact text.
 */
export const writeIndentedCanary = async (directory: string, name = 'claude-cli-npm') => {
  const parsed: unknown = JSON.parse(await readFile(join(canaryEvals, name, 'eval.json'), 'utf8'));
  const text = JSON.stringify(parsed, null, 7);
  await writeFile(join(directory, 'eval.json'), text);
  return text;
};

/** A canary whose agent waits long enough for a second execution's trial to start beside it. */
export const setupWaitingCanary = async (account: Account): Promise<Eval> => {
  const directory = await scratchDirectory('malm-black-box-waiting-');
  const text = await readFile(join(canaryEvals, 'claude-cli-npm', 'eval.json'), 'utf8');
  // Once a prompt scripts the fake agent, the graded command has to be scripted too.
  const run = 'fake-run: `timeout 90 tail -f /dev/null` fake-run: `semver 1.2.3`';
  await writeFile(join(directory, 'eval.json'), text.replace('Run exactly', `${run} Run exactly`));
  return setupDirectory(account, directory);
};

/** The running trial sandboxes as `[execution, Compose project, owning server]`. */
export const trialSandboxes = async (): Promise<[string, string, string][]> => {
  const format =
    '{{.Label "com.malm.evaluation-run"}} {{.Label "com.docker.compose.project"}} {{.Label "com.malm.server"}}';
  const listed = await docker('docker', [
    'ps',
    '--filter',
    'label=com.malm.evaluation-run',
    '--format',
    format,
  ]);
  return names(listed.stdout).map((line) => {
    const [execution = '', project = '', server = ''] = line.split(' ');
    return [execution, project, server];
  });
};

export const executeEval = async (account: Account, evaluation: Eval): Promise<string> => {
  const run = await malm(account, ['eval', 'execute', '--evaluation', evaluation.id], {
    cwd: evaluation.directory,
  });
  if (!run.envelope.ok) {
    throw new Error(`eval execute failed: ${run.stdout}`);
  }
  return dataOf(executeSchema, run).execution.execution_id;
};

/** Execute only the named trials of the matrix. */
export const executeSelectedTrials = async (
  account: Account,
  evaluation: Eval,
  trials: readonly string[],
): Promise<string> => {
  const run = await malm(
    account,
    [
      'eval',
      'execute',
      '--evaluation',
      evaluation.id,
      ...trials.flatMap((trial) => ['--trial', trial]),
    ],
    { cwd: evaluation.directory },
  );
  if (!run.envelope.ok) {
    throw new Error(`eval execute failed: ${run.stdout}`);
  }
  return dataOf(executeSchema, run).execution.execution_id;
};

/**
 * Block until the execution is terminal; exits as `results --check` would, and
 * never cancels. After a rerun pass its request ID, or the watch could end on
 * the earlier, still terminal state.
 */
export const watchExecution = (
  account: Account,
  execution: string,
  options: { readonly request?: string; readonly timeoutSeconds?: number } = {},
) => {
  const timeoutSeconds = options.timeoutSeconds ?? 900;
  return malm(
    account,
    [
      'execution',
      'show',
      execution,
      '--watch',
      '--interval',
      '3',
      '--timeout',
      String(timeoutSeconds),
      ...(options.request === undefined ? [] : ['--request', options.request]),
    ],
    { timeoutMs: (timeoutSeconds + 60) * 1000 },
  );
};

export const checkResults = (account: Account, execution: string) =>
  malm(account, ['execution', 'results', execution, '--check']);

export const resultsVerdict = (run: CliResult) => dataOf(resultsSchema, run).verdict;

type Target = { readonly evaluation: Eval; readonly execution: string };

/** Download an execution's evidence into a fresh directory named `name`. */
export const downloadEvidence = async (account: Account, target: Target, name: string) => {
  const output = join(await scratchDirectory('malm-black-box-download-'), name);
  const run = await malm(account, ['execution', 'download', target.execution, '--output', output]);
  return { run, output };
};

/** What a finished trial's checkpoint keeps; a missing item is named so the failure says what is gone. */
const requiredEvidence: readonly (readonly [string, RegExp])[] = [
  ['trial record', /^trials\/[^/]+\/attempts\/\d+\/trial\.json$/u],
  ['grade', /^grades\//u],
  ['recovery envelope', /^trials\/[^/]+\/attempts\/\d+\/recovery\.json$/u],
  ['public trace', /\/traces\//u],
];

const fileSize = (path: string) =>
  stat(path).then(
    (info) => info.size,
    () => null,
  );

const trialProblems = async (name: string, directory: string): Promise<string[]> => {
  const receipt = receiptSchema.parse(
    JSON.parse(await readFile(join(directory, '.malm-download.json'), 'utf8')),
  );
  const problems = receipt.complete ? [] : [`trial ${name}: receipt is not complete`];
  for (const [label, pattern] of requiredEvidence) {
    if (!receipt.manifest.files.some((file) => pattern.test(file.path))) {
      problems.push(`trial ${name}: no ${label}`);
    }
  }
  for (const file of receipt.manifest.files) {
    const size = await fileSize(join(directory, file.path));
    if (size !== file.bytes) {
      problems.push(`trial ${name}: ${file.path} ${size === null ? 'missing' : 'wrong size'}`);
    }
  }
  return problems;
};

/**
 * Problems in a downloaded evidence directory: a receipt that is not complete,
 * a listed file that is missing or the wrong size, or a missing kind of record.
 * Empty means the user holds everything the receipt promised.
 */
export const evidenceProblems = async (output: string): Promise<string[]> => {
  const root = join(output, 'trial-results');
  const trials = (await readdir(root, { withFileTypes: true })).filter((entry) =>
    entry.isDirectory(),
  );
  if (trials.length === 0) {
    return ['no trial evidence downloaded'];
  }
  const problems: string[] = [];
  for (const trial of trials) {
    problems.push(...(await trialProblems(trial.name, join(root, trial.name))));
  }
  return problems;
};

const names = (...outputs: string[]) =>
  outputs.flatMap((output) => output.split('\n')).filter((name) => name.trim() !== '');

/** A container labelled as another server's run, which this server's `down` must not touch. */
export const otherServerContainer = async () => {
  const { stdout } = await docker('docker', [
    'create',
    '--label',
    'com.malm.evaluation-run=other',
    '--label',
    'com.malm.server=other',
    'alpine',
  ]);
  const id = stdout.trim();
  return {
    exists: async () =>
      (await docker('docker', ['ps', '--all', '--quiet', '--no-trunc'])).stdout.includes(id),
    remove: () => docker('docker', ['rm', '--force', id]),
  };
};

/** Containers and volumes still labelled as part of one Malm server's Compose project. */
export const serverLeftovers = async (project: string): Promise<string[]> => {
  const filter = ['--filter', `label=com.docker.compose.project=${project}`];
  const containers = await docker('docker', ['ps', '--all', '--format', '{{.Names}}', ...filter]);
  const volumes = await docker('docker', ['volume', 'ls', '--format', '{{.Name}}', ...filter]);
  return names(containers.stdout, volumes.stdout);
};

/** Poll until `read` returns a value; a fixed sleep would be a guess about timing. */
export const waitFor = async <T>(
  description: string,
  read: () => Promise<T | undefined>,
  timeoutMs = 180_000,
): Promise<T> => {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${description}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
};

/** Wait until the execution's trials are running, so a cancel or a crash lands mid-trial. */
export const waitForTrialRunning = (account: Account, execution: string) =>
  waitFor('the trial to start running', async () => {
    const shown = dataOf(showSchema, await malm(account, ['execution', 'show', execution]));
    if (shown.status === 'completed' || shown.status === 'failed' || shown.status === 'cancelled') {
      throw new Error(
        `The execution ended (${shown.status}) before its trial could be interrupted.`,
      );
    }
    return shown.stages.trials.state === 'running' ? true : undefined;
  });

export const cancelExecution = (account: Account, execution: string) =>
  malm(account, ['execution', 'cancel', execution]);

/** Rerun every saved trial of an execution as a new attempt. */
export const rerunExecution = async (account: Account, target: Target) => {
  const run = await malm(account, [
    'execution',
    'rerun',
    '--evaluation',
    target.evaluation.id,
    '--execution',
    target.execution,
  ]);
  return { run, request: dataOf(rerunSchema, run).execution.request_id };
};

export const dryRunEval = async (account: Account, evaluation: Eval) => {
  const run = await malm(account, ['eval', 'execute', '--evaluation', evaluation.id, '--dry-run'], {
    cwd: evaluation.directory,
  });
  return { run, data: dataOf(dryRunSchema, run) };
};

/** Trial sandboxes carry the evaluation-run label; reviewers and their proxies are named for what they are. */
export const leftoverContainers = async (): Promise<string[]> => {
  const format = ['ps', '--all', '--format', '{{.Names}}'];
  const trials = await docker('docker', [...format, '--filter', 'label=com.malm.evaluation-run']);
  const reviewers = await docker('docker', [...format, '--filter', 'name=^malm-review']);
  return names(trials.stdout, reviewers.stdout);
};

/** Containers of one execution on one server, so a test never touches anyone else's. */
export const executionContainers = async (
  project: string,
  execution: string,
): Promise<string[]> => {
  const { stdout } = await docker('docker', [
    'ps',
    '--all',
    '--format',
    '{{.Names}}',
    '--filter',
    `label=com.malm.server=${project}`,
    '--filter',
    `label=com.malm.evaluation-run=${execution}`,
  ]);
  return names(stdout);
};

export const removeExecutionContainers = async (
  project: string,
  execution: string,
): Promise<void> => {
  const containers = await executionContainers(project, execution);
  if (containers.length > 0) {
    await docker('docker', ['rm', '--force', ...containers]);
  }
};

/** Stop the server's controller container with no warning, then start it again, as a crash would. */
export const crashController = async (project: string): Promise<void> => {
  const { stdout } = await docker('docker', [
    'ps',
    '--quiet',
    '--filter',
    `label=com.docker.compose.project=${project}`,
    '--filter',
    'label=com.docker.compose.service=controller',
  ]);
  const id = stdout.trim();
  await docker('docker', ['kill', id]);
  await docker('docker', ['start', id]);
};

/** Every attempt directory a download holds: `[trial record path, attempt number]`. */
const attemptDirectories = async (output: string): Promise<[string, string][]> => {
  const found: [string, string][] = [];
  const results = join(output, 'trial-results');
  for (const index of await readdir(results)) {
    const trials = join(results, index, 'trials');
    for (const trial of await readdir(trials)) {
      for (const attempt of await readdir(join(trials, trial, 'attempts'))) {
        found.push([join(trials, trial, 'attempts', attempt, 'trial.json'), attempt]);
      }
    }
  }
  return found;
};

/** The attempt numbers a download holds, one per saved attempt. */
export const attemptsIn = async (output: string) =>
  (await attemptDirectories(output)).map(([, attempt]) => attempt);

/** Where the download keeps the first trial's record. */
export const firstTrialRecord = async (output: string) => {
  const [first] = await attemptDirectories(output);
  if (first === undefined) {
    throw new Error('The download holds no trial.');
  }
  return first[0];
};

/** The canary with two ids each used twice: across scenarios, and across kinds in one scenario. */
export const writeRepeatedIdEval = async (directory: string) => {
  const canary = jsonObjectSchema.parse(JSON.parse(await writeIndentedCanary(directory)));
  const scenario = (id: string, ids: string[]) => ({
    id,
    prompt: 'Do the task.',
    expectations: ids.map((expectation) => ({ id: expectation, text: 'The answer is right.' })),
  });
  const requirement = {
    id: 'call',
    kind: 'cli',
    match: { any_of: [{ prefix: ['semver'] }] },
    expect: { exit_code: 0 },
  };
  const scenarios = [
    { ...scenario('first', ['shared', 'call']), requirements: [requirement] },
    scenario('second', ['shared']),
  ];
  await writeFile(join(directory, 'eval.json'), JSON.stringify({ ...canary, scenarios }));
};

/** The same canary with three schema errors, each at its own path. */
export const writeBrokenEval = async () => {
  const directory = await scratchDirectory('malm-black-box-format-broken-');
  const canary = jsonObjectSchema.parse(
    JSON.parse(await readFile(join(canaryEvals, 'claude-cli-npm', 'eval.json'), 'utf8')),
  );
  const text = JSON.stringify(
    {
      ...Object.fromEntries(Object.entries(canary).filter(([key]) => key !== 'name')),
      interface: { kind: 'bogus' },
      settings: { repetitions: 0 },
    },
    null,
    2,
  );
  await writeFile(join(directory, 'eval.json'), text);
  return { directory, original: text };
};
