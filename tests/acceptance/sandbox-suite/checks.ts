/**
 * The checks the shared suite runs on one sandbox. Each check is independent:
 * a failure is recorded as a bad row and the remaining checks still run, so one
 * report shows everything that is wrong.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { downloadedReviewGrades, inspectDownloadedEvidence } from './evidence.ts';
import type { LoadedEval } from './evals.ts';
import {
  cancelExecution,
  downloadEvidence,
  executeEvaluation,
  executionStatus,
  resultsCheck,
  waitForAnalysis,
  setupEvaluation,
  waitForSettled,
  type MalmLoop,
  type TrialIds,
} from './malm.ts';
import type { SandboxProbe } from './sandbox-probe.ts';
import { crashController } from './sandbox-probe.ts';
import {
  describeAttempts,
  describeEvidence,
  describeKey,
  describeLeftovers,
  describeRelease,
  describeResultsExit,
  describeStatus,
  emptyObservation,
  isTerminalStatus,
  sleep,
  verdictFor,
  type Observation,
  type Sandbox,
  type SuiteCheck,
  type SuiteCheckId,
  type Verdict,
} from './suite.ts';

const pollIntervalMs = 5_000;
const cleanupTimeoutMs = 180_000;

export type PreparedEval = {
  readonly pick: LoadedEval['pick'];
  readonly directory: string;
};

export type SuiteContext = {
  readonly loop: MalmLoop;
  readonly sandbox: Sandbox;
  readonly probe: SandboxProbe;
  readonly checks: readonly SuiteCheck[];
  readonly evals: readonly PreparedEval[];
  readonly runDirectory: string;
  readonly modelKeyDigest: string;
  /** A plan login pays for the models, so the model-key row is not checked. */
  readonly planLogin: boolean;
  /** Executions this run started, so leftovers and probes never read another run. */
  readonly startedExecutions: Set<string>;
  /** The `resource_release` the passing trial settled with; read by the leftovers check. */
  readonly passingRelease: { value: string | null };
  readonly signal: AbortSignal;
  readonly notify: (message: string) => void;
};

export type Row = {
  readonly check: SuiteCheck;
  readonly actual: string;
  readonly verdict: Verdict;
};

/** Copy each canary eval into the run directory so setup never writes into the checkout. */
export const prepareEvals = async (
  loaded: readonly LoadedEval[],
  runDirectory: string,
): Promise<readonly PreparedEval[]> => {
  const prepared: PreparedEval[] = [];
  for (const evalEntry of loaded) {
    const directory = join(runDirectory, 'evals', evalEntry.pick.name);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, 'eval.json'), evalEntry.text, { mode: 0o600 });
    prepared.push({ pick: evalEntry.pick, directory });
  }
  return prepared;
};

const checkOf = (run: SuiteContext, id: SuiteCheckId): SuiteCheck => {
  const check = run.checks.find((entry) => entry.id === id);
  if (check === undefined) {
    throw new Error(`Suite check ${id} is missing.`);
  }
  return check;
};

const preparedOf = (run: SuiteContext, id: LoadedEval['pick']['check']): PreparedEval => {
  const prepared = run.evals.find((entry) => entry.pick.check === id);
  if (prepared === undefined) {
    throw new Error(`Suite eval for ${id} is missing.`);
  }
  return prepared;
};

type RowInput = {
  readonly check: SuiteCheck;
  readonly observed: Observation;
  readonly actual: string;
};

const toRow = (run: SuiteContext, input: RowInput): Row => ({
  check: input.check,
  actual: input.actual,
  verdict: verdictFor(input.check, input.observed, run.sandbox),
});

const startTrial = async (loop: MalmLoop, prepared: PreparedEval): Promise<TrialIds> => {
  const evaluation = await setupEvaluation(loop, prepared.directory);
  const execution = await executeEvaluation(loop, evaluation);
  return { evaluation, execution };
};

/** Remember an execution as soon as it exists, so cleanup waits for exactly this run. */
const track = (run: SuiteContext, trial: TrialIds): TrialIds => {
  run.startedExecutions.add(trial.execution);
  return trial;
};

/** Any failure after a trial starts must stop its paid work, not just report it. */
const withTrial = async <T>(
  loop: MalmLoop,
  trial: TrialIds,
  action: () => Promise<T>,
): Promise<T> => {
  try {
    return await action();
  } catch (error) {
    try {
      await cancelExecution(loop, trial);
    } catch {
      // The execution may already be terminal, or the interrupt already stopped it.
    }
    throw error;
  }
};

type ProbeMerge = {
  readonly found: boolean | null;
  readonly problem: string | null;
};

/** Probe each container of this execution once per poll; report found > clear > error. */
type ProbeRequest = {
  readonly execution: string;
  readonly digest: string;
};

const probeNewSandboxes = async (run: SuiteContext, request: ProbeRequest): Promise<ProbeMerge> => {
  let found: boolean | null = null;
  let problem: string | null = null;
  for (const sandbox of await run.probe.list(request.execution)) {
    const probe = await run.probe.key(sandbox, request.digest);
    if (probe.kind === 'error') {
      problem ??= probe.message;
      continue;
    }
    if (probe.found) {
      return { found: true, problem };
    }
    found = false;
  }
  return { found, problem };
};

type WatchedTrial = {
  readonly status: string;
  readonly keyFound: boolean | null;
  readonly keyProblem: string | null;
};

const watchWithProbe = async (
  run: SuiteContext,
  trial: TrialIds,
  request: ProbeRequest,
): Promise<WatchedTrial> => {
  const { loop } = run;
  const deadline = Date.now() + loop.timeoutMs;
  let keyFound: boolean | null = null;
  let keyProblem: string | null = null;
  let status = await executionStatus(loop, trial);
  while (!isTerminalStatus(status) && Date.now() < deadline) {
    const probe = await probeNewSandboxes(run, request);
    if (probe.found === true) {
      keyFound = true;
      keyProblem = null;
    } else if (probe.found === false) {
      keyFound ??= false;
      keyProblem = null;
    } else {
      keyProblem ??= probe.problem;
    }
    await sleep(pollIntervalMs);
    status = await executionStatus(loop, trial);
  }
  assertFinished(status, loop.timeoutMs / 1000);
  return { status, keyFound, keyProblem };
};

const timeoutError = (seconds: number): Error =>
  new Error(`The execution did not reach a final state within ${String(seconds)}s.`);

const unknownError = (): Error =>
  new Error('The execution status became unknown; cancellation was requested.');

/** Stop waiting, and let the caller cancel, on an unobservable or unfinished execution. */
const assertFinished = (status: string, seconds: number): void => {
  if (status === 'unknown') {
    throw unknownError();
  }
  if (!isTerminalStatus(status)) {
    throw timeoutError(seconds);
  }
};

const waitForTerminal = async (loop: MalmLoop, trial: TrialIds): Promise<string> => {
  const deadline = Date.now() + loop.timeoutMs;
  let status = await executionStatus(loop, trial);
  while (!isTerminalStatus(status) && Date.now() < deadline) {
    await sleep(pollIntervalMs);
    status = await executionStatus(loop, trial);
  }
  assertFinished(status, loop.timeoutMs / 1000);
  return status;
};

const waitForRunning = async (loop: MalmLoop, trial: TrialIds): Promise<string> => {
  const deadline = Date.now() + Math.min(loop.timeoutMs, 600_000);
  let status = await executionStatus(loop, trial);
  while (status !== 'running' && !isTerminalStatus(status) && Date.now() < deadline) {
    await sleep(pollIntervalMs);
    status = await executionStatus(loop, trial);
  }
  if (status === 'unknown') {
    throw unknownError();
  }
  if (status !== 'running' && !isTerminalStatus(status)) {
    throw timeoutError(Math.min(loop.timeoutMs, 600_000) / 1000);
  }
  return status;
};

type PassingOutcome = {
  readonly trial: TrialIds;
  readonly status: string;
  readonly resultsExit: number;
  readonly resultsFailure: string | null;
  readonly keyFound: boolean | null;
  readonly keyProblem: string | null;
};

const passingTrial = async (run: SuiteContext, prepared: PreparedEval): Promise<PassingOutcome> => {
  const evaluation = await setupEvaluation(run.loop, prepared.directory);
  const trial = track(run, {
    evaluation,
    execution: await executeEvaluation(run.loop, evaluation),
  });
  return await withTrial(run.loop, trial, async () => {
    const watched = await watchWithProbe(run, trial, {
      execution: trial.execution,
      digest: run.modelKeyDigest,
    });
    run.passingRelease.value = await waitForSettled(run.loop, trial);
    const results = await resultsCheck(run.loop, trial);
    return {
      trial,
      ...watched,
      resultsExit: results.code,
      resultsFailure: results.failure,
    };
  });
};

const describeError = (error: unknown) =>
  error instanceof Error ? error.message : 'the download failed';

type Downloaded = {
  readonly problems: readonly string[] | null;
  /** The grade of each review in the downloaded grade files; null when nothing was read. */
  readonly reviewGrades: readonly string[] | null;
};

/** A download or inventory failure belongs to the evidence row, not to the trial that passed. */
const downloadPassing = async (
  run: SuiteContext,
  outcome: PassingOutcome,
  name: string,
): Promise<Downloaded> => {
  if (outcome.resultsExit !== 0) {
    return { problems: null, reviewGrades: null };
  }
  try {
    const output = join(run.runDirectory, 'evidence', name);
    await mkdir(join(run.runDirectory, 'evidence'), { recursive: true, mode: 0o700 });
    await downloadEvidence(run.loop, outcome.trial, output);
    return {
      problems: await inspectDownloadedEvidence(output),
      reviewGrades: await downloadedReviewGrades(output),
    };
  } catch (error) {
    return { problems: [describeError(error)], reviewGrades: null };
  }
};

const rowsForPassing = async (
  run: SuiteContext,
  prepared: PreparedEval,
): Promise<readonly Row[]> => {
  const outcome = await passingTrial(run, prepared);
  const { problems, reviewGrades } = await downloadPassing(run, outcome, prepared.pick.name);
  return [
    toRow(run, {
      check: checkOf(run, 'passing'),
      observed: { ...emptyObservation(), status: outcome.status, resultsExit: outcome.resultsExit },
      actual: describeResultsExit(outcome.resultsExit, outcome.resultsFailure),
    }),
    await rowForAnalysis(run, outcome),
    toRow(run, {
      check: checkOf(run, 'review'),
      observed: { ...emptyObservation(), reviewGrades },
      actual:
        reviewGrades === null ? 'no grade read' : `reviews: ${reviewGrades.join(', ') || 'none'}`,
    }),
    toRow(run, {
      check: checkOf(run, 'model-key'),
      observed: {
        ...emptyObservation(),
        modelKeyFound: outcome.keyFound,
        planLogin: run.planLogin,
      },
      actual: describeKey(outcome.keyFound, run.planLogin, outcome.keyProblem),
    }),
    toRow(run, {
      check: checkOf(run, 'evidence'),
      observed: { ...emptyObservation(), evidenceProblems: problems },
      actual: problems === null ? 'passing trial did not pass' : describeEvidence(problems),
    }),
  ];
};

/** The analysis Malm ran on the passing execution; the canary has nothing for `execution review`. */
const rowForAnalysis = async (run: SuiteContext, outcome: PassingOutcome): Promise<Row> => {
  if (outcome.resultsExit !== 0) {
    return toRow(run, {
      check: checkOf(run, 'analysis'),
      observed: emptyObservation(),
      actual: 'passing trial did not pass',
    });
  }
  try {
    const analysisState = await waitForAnalysis(run.loop, outcome.trial);
    return toRow(run, {
      check: checkOf(run, 'analysis'),
      observed: { ...emptyObservation(), analysisState },
      actual: `analysis ${analysisState}`,
    });
  } catch (error) {
    return toRow(run, {
      check: checkOf(run, 'analysis'),
      observed: emptyObservation(),
      actual: describeError(error),
    });
  }
};

const rowsForResults = async (
  run: SuiteContext,
  id: SuiteCheckId,
  prepared: PreparedEval,
): Promise<readonly Row[]> => {
  const trial = track(run, await startTrial(run.loop, prepared));
  return await withTrial(run.loop, trial, async () => {
    const status = await waitForTerminal(run.loop, trial);
    await waitForSettled(run.loop, trial);
    const results = await resultsCheck(run.loop, trial);
    return [
      toRow(run, {
        check: checkOf(run, id),
        observed: { ...emptyObservation(), status, resultsExit: results.code },
        actual: describeResultsExit(results.code, results.failure),
      }),
    ];
  });
};

const rowsForCancel = async (
  run: SuiteContext,
  prepared: PreparedEval,
): Promise<readonly Row[]> => {
  const trial = track(run, await startTrial(run.loop, prepared));
  return await withTrial(run.loop, trial, async () => {
    const running = await waitForRunning(run.loop, trial);
    if (running !== 'running') {
      return [
        toRow(run, {
          check: checkOf(run, 'cancel'),
          observed: { ...emptyObservation(), status: running },
          actual: `never reached running (${describeStatus(running)})`,
        }),
      ];
    }
    await cancelExecution(run.loop, trial);
    await waitForTerminal(run.loop, trial);
    await waitForSettled(run.loop, trial);
    const status = await executionStatus(run.loop, trial);
    return [
      toRow(run, {
        check: checkOf(run, 'cancel'),
        observed: { ...emptyObservation(), status },
        actual: describeStatus(status),
      }),
    ];
  });
};

const rememberAttempts = async (run: SuiteContext, trial: TrialIds, seen: Set<string>) => {
  for (const attempt of await run.probe.attempts(trial.execution)) {
    seen.add(attempt);
  }
};

/** Poll until the execution ends, remembering every attempt that ever had a sandbox. */
const watchAttempts = async (
  run: SuiteContext,
  trial: TrialIds,
  seen: Set<string>,
): Promise<string> => {
  const deadline = Date.now() + run.loop.timeoutMs;
  let status = await executionStatus(run.loop, trial);
  while (!isTerminalStatus(status) && Date.now() < deadline) {
    await rememberAttempts(run, trial, seen);
    await sleep(pollIntervalMs);
    status = await executionStatus(run.loop, trial);
  }
  assertFinished(status, run.loop.timeoutMs / 1000);
  return status;
};

/** Real-trial only: the controller dies mid-trial, and the trial reruns once, never resumes. */
const rowsForRerun = async (run: SuiteContext, prepared: PreparedEval): Promise<readonly Row[]> => {
  const trial = track(run, await startTrial(run.loop, prepared));
  return await withTrial(run.loop, trial, async () => {
    const seen = new Set<string>();
    const deadline = Date.now() + Math.min(run.loop.timeoutMs, 600_000);
    while (seen.size === 0 && Date.now() < deadline) {
      await rememberAttempts(run, trial, seen);
      await sleep(pollIntervalMs);
    }
    if (seen.size === 0) {
      throw new Error('The trial never started a sandbox, so the controller was not stopped.');
    }
    await crashController(run.loop.repoRoot);
    const status = await watchAttempts(run, trial, seen);
    await waitForSettled(run.loop, trial);
    return [
      toRow(run, {
        check: checkOf(run, 'rerun'),
        observed: { ...emptyObservation(), status, attemptsSeen: seen.size },
        actual: describeAttempts(status, seen.size),
      }),
    ];
  });
};

const rowsForLeftovers = async (run: SuiteContext): Promise<readonly Row[]> => {
  if (!run.sandbox.canFindAndDelete) {
    const resourceRelease = run.passingRelease.value;
    return [
      toRow(run, {
        check: checkOf(run, 'leftovers'),
        observed: { ...emptyObservation(), resourceRelease },
        actual: describeRelease(resourceRelease),
      }),
    ];
  }
  const count = await run.probe.waitForNone([...run.startedExecutions], cleanupTimeoutMs);
  const notChecked = (await run.probe.notChecked?.()) ?? null;
  return [
    toRow(run, {
      check: checkOf(run, 'leftovers'),
      observed: {
        ...emptyObservation(),
        leftoverSandboxes: count,
        leftoversNotChecked: notChecked,
      },
      actual: describeLeftovers(count, notChecked),
    }),
  ];
};

const attempt = async (
  run: SuiteContext,
  ids: readonly SuiteCheckId[],
  action: () => Promise<readonly Row[]>,
): Promise<readonly Row[]> => {
  try {
    if (run.signal.aborted) {
      throw new Error('Interrupted.');
    }
    return await action();
  } catch (error) {
    if (run.signal.aborted) {
      throw error;
    }
    const actual = error instanceof Error ? error.message : 'failed';
    return ids.map((id) =>
      toRow(run, { check: checkOf(run, id), observed: emptyObservation(), actual }),
    );
  }
};

export const executeChecks = async (run: SuiteContext): Promise<readonly Row[]> => {
  const passing = preparedOf(run, 'passing');
  const rows: Row[] = [];
  run.notify(`Passing trial ${passing.pick.name}`);
  rows.push(
    ...(await attempt(run, ['passing', 'analysis', 'review', 'model-key', 'evidence'], () =>
      rowsForPassing(run, passing),
    )),
  );
  run.notify(`Failing trial ${preparedOf(run, 'failing').pick.name}`);
  rows.push(
    ...(await attempt(run, ['failing'], () =>
      rowsForResults(run, 'failing', preparedOf(run, 'failing')),
    )),
  );
  run.notify(`MCP trial ${preparedOf(run, 'mcp').pick.name}`);
  rows.push(
    ...(await attempt(run, ['mcp'], () => rowsForResults(run, 'mcp', preparedOf(run, 'mcp')))),
  );
  run.notify(`Cancel mid-trial ${passing.pick.name}`);
  rows.push(...(await attempt(run, ['cancel'], () => rowsForCancel(run, passing))));
  run.notify(`Controller stopped mid-trial ${passing.pick.name}`);
  rows.push(...(await attempt(run, ['rerun'], () => rowsForRerun(run, passing))));
  run.notify('Waiting for sandboxes to stop');
  rows.push(...(await attempt(run, ['leftovers'], () => rowsForLeftovers(run))));
  const order = new Map(run.checks.map((check, index) => [check.id, index]));
  return [...rows].sort(
    (left, right) => (order.get(left.check.id) ?? 0) - (order.get(right.check.id) ?? 0),
  );
};
