/**
 * Group 3 of #464, the cases that need a server: one execution ID followed with
 * `show --watch`, analysis as part of the execution, and the envelope of each
 * command. The fake model answers the agent, so no model key exists anywhere.
 * Tests share one server and run in order; three executions cover all of them.
 *
 * The analyst reaches the fake too (the local model URL is forwarded to its
 * reviewer), so analysis completes keyless: the watch ends only after it, a cancel
 * keeps finished work, and a regrade labels the old report until the new one is ready.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';

import { dataOf, malm, startMalm } from './support/cli.ts';
import type { CliResult } from './support/cli.ts';
import {
  cancelExecution,
  checkResults,
  downloadEvidence,
  dryRunEval,
  evidenceProblems,
  executeEval,
  leftoverContainers,
  resultsVerdict,
  setupCanary,
  setupCrowdedCanary,
  setupDirectory,
  waitFor,
  watchExecution,
  writeIndentedCanary,
} from './support/runs.ts';
import type { Eval } from './support/runs.ts';
import { analysisReport, regrade, settledStages } from './support/regrade.ts';
import { scratchDirectory } from './support/scratch.ts';
import {
  cancelSchema,
  analysisFileSchema,
  downloadAnalysisSchema,
  downloadSchema,
  failureEnvelopeSchema,
  formatSchema,
  progressEventSchema,
  resultsIdSchema,
  savedPreviewSchema,
  statusSchema,
  successEnvelopeSchema,
  watchSchema,
} from './support/shapes.schema.ts';
import { addPlaceholderModelSecret, startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

let stack: Stack;
// startStack cleans up after itself when the server never comes up.
let started = false;
// 3.6 to 3.9 leave the first run going on purpose; no container check until it ends.
let inFlight = false;

beforeAll(async () => {
  stack = await startStack();
  started = true;
  const secret = await addPlaceholderModelSecret(stack.account);
  expect(secret.code).toBe(0);
});

afterEach(async ({ task }) => {
  if (started && task.result?.state === 'fail') {
    await stack.saveLogs();
  }
});

afterAll(async () => {
  if (started) {
    await stack.dispose();
  }
});

// After every case no trial, reviewer or child container is left.
afterEach(async () => {
  if (started && !inFlight) {
    await waitFor(
      'Malm containers to be gone',
      async () => ((await leftoverContainers()).length === 0 ? true : undefined),
      60_000,
    ).catch(() => undefined);
    expect(await leftoverContainers()).toStrictEqual([]);
  }
});

const noExecution = '11111111-1111-4111-8111-111111111111';

const show = async (execution: string) =>
  dataOf(statusSchema, await malm(stack.account, ['execution', 'show', execution]));

const progressOf = (run: CliResult) => run.progress.map((line) => progressEventSchema.parse(line));

/** Progress lines are printed once per change: two equal neighbours would be noise. */
const repeatedProgress = (run: CliResult) =>
  run.progress.filter(
    (line, index) => JSON.stringify(line) === JSON.stringify(run.progress[index - 1]),
  );

type Finished = Eval & { execution: string };

// The first evaluation is written badly indented, then formatted by `malm format`.
let main: Finished;
let mainWatch: CliResult;
let failingWatch: CliResult;
// The second passing run is the one analysis is cancelled on and regraded.
let cancelled: Finished;

describe('one execution ID, followed with show --watch', () => {
  test('3.2 a file formatted by malm format is accepted by eval setup', async () => {
    const directory = await scratchDirectory('malm-black-box-formatted-');
    const original = await writeIndentedCanary(directory);
    const format = await malm(stack.account, ['format', 'eval.json'], { cwd: directory });
    const evaluation = await setupDirectory(stack.account, directory);
    expect({
      format: format.code,
      formatted: dataOf(formatSchema, format).formatted,
      setup: evaluation.setup.code,
      rewritten: original !== (await readFile(join(directory, 'eval.json'), 'utf8')),
    }).toStrictEqual({ format: 0, formatted: true, setup: 0, rewritten: true });
    expect(evaluation.setup.envelope.next).toContain('eval execute');
    main = { ...evaluation, execution: '' };
  });

  test('3.6 show during a run has the stage and its three stages, and next names show --watch', async () => {
    main.execution = await executeEval(stack.account, main);
    inFlight = true;
    const run = await malm(stack.account, ['execution', 'show', main.execution]);
    const status = dataOf(statusSchema, run);
    expect({
      code: run.code,
      id: status.id,
      stage: status.stage,
      verdict: status.verdict,
    }).toStrictEqual({
      code: 0,
      id: main.execution,
      stage: 'trials',
      verdict: null,
    });
    expect(run.envelope.next).toContain(`execution show ${main.execution} --watch`);
  });

  test('3.8 a watch that times out exits 1 and the run keeps going', async () => {
    const run = await malm(stack.account, [
      'execution',
      'show',
      main.execution,
      '--watch',
      '--interval',
      '1',
      '--timeout',
      '1',
    ]);
    const watch = dataOf(watchSchema, run);
    const after = await show(main.execution);
    expect({
      code: run.code,
      reason: watch.observation.reason,
      stillGoing: ['queued', 'preparing', 'running', 'completed'].includes(after.status),
    }).toStrictEqual({ code: 1, reason: 'timeout', stillGoing: true });
    expect(watch.observation.message).toContain('did not cancel');
  });

  test('3.9 interrupting a watch exits 130, says the work was not cancelled and leaves the run going', async () => {
    const watch = startMalm(stack.account, [
      'execution',
      'show',
      main.execution,
      '--watch',
      '--interval',
      '1',
    ]);
    try {
      await waitFor('the watch to print its first progress line', () =>
        Promise.resolve(watch.output().includes('"event":"progress"') ? true : undefined),
      );
    } catch (error) {
      watch.kill();
      throw error;
    }
    watch.interrupt();
    const run = await watch.finished().finally(() => {
      watch.kill();
    });
    if (run === null) {
      throw new Error('The interrupted watch was killed by a signal and printed no envelope.');
    }
    const interrupted = run;
    expect({
      code: interrupted.code,
      reason: dataOf(watchSchema, interrupted).observation.reason,
    }).toStrictEqual({ code: 130, reason: 'interrupted' });
    expect(dataOf(watchSchema, interrupted).observation.message).toContain('was not cancelled');
    expect(['cancelled', 'failed']).not.toContain((await show(main.execution)).status);
  });

  test('3.7 a passing run: no progress line repeats, the envelope is last, and exit 0 as results --check', async () => {
    mainWatch = await watchExecution(stack.account, main.execution);
    inFlight = false;
    const check = await checkResults(stack.account, main.execution);
    expect({
      watch: mainWatch.code,
      check: check.code,
      verdict: resultsVerdict(check),
      grading: dataOf(watchSchema, mainWatch).observation.grading,
      reason: dataOf(watchSchema, mainWatch).observation.reason,
      repeated: repeatedProgress(mainWatch),
    }).toStrictEqual({
      watch: 0,
      check: 0,
      verdict: 'passed',
      grading: 'passed',
      reason: 'terminal',
      repeated: [],
    });
    expect(progressOf(mainWatch).length).toBeGreaterThan(0);
  });

  test('3.7 a failing run: no progress line repeats and the watch exits 2 as results --check does', async () => {
    const evaluation = await setupCanary(stack.account, 'claude-fail-call-limit');
    const failing = { ...evaluation, execution: await executeEval(stack.account, evaluation) };
    const watch = await watchExecution(stack.account, failing.execution);
    failingWatch = watch;
    const check = await checkResults(stack.account, failing.execution);
    expect({
      watch: watch.code,
      check: check.code,
      verdict: resultsVerdict(check),
      grading: dataOf(watchSchema, watch).observation.grading,
      repeated: repeatedProgress(watch),
    }).toStrictEqual({ watch: 2, check: 2, verdict: 'failed', grading: 'failed', repeated: [] });
  });

  test('3.12 the ID from eval execute works in show, results, cancel, rerun and download', async () => {
    const output = join(await scratchDirectory('malm-black-box-id-'), 'download');
    const evaluation = ['--evaluation', main.id, '--execution', main.execution];
    const runs = {
      show: await malm(stack.account, ['execution', 'show', main.execution]),
      results: await malm(stack.account, ['execution', 'results', main.execution]),
      cancel: await malm(stack.account, ['execution', 'cancel', main.execution]),
      rerun: await malm(stack.account, ['execution', 'rerun', ...evaluation, '--dry-run']),
      download: await malm(stack.account, [
        'execution',
        'download',
        main.execution,
        '--output',
        output,
      ]),
    };
    expect({
      codes: Object.fromEntries(Object.entries(runs).map(([name, run]) => [name, run.code])),
      ids: {
        show: dataOf(statusSchema, runs.show).id,
        results: dataOf(resultsIdSchema, runs.results).execution_id,
        cancel: dataOf(cancelSchema, runs.cancel).execution.id,
        rerun: dataOf(savedPreviewSchema, runs.rerun).execution_id,
        download: dataOf(resultsIdSchema, runs.download).execution_id,
      },
    }).toStrictEqual({
      codes: { show: 0, results: 0, cancel: 0, rerun: 0, download: 0 },
      ids: {
        show: main.execution,
        results: main.execution,
        cancel: main.execution,
        rerun: main.execution,
        download: main.execution,
      },
    });
    // A cancel on a finished run records nothing: it changes no work.
    expect(dataOf(cancelSchema, runs.cancel).cancellation_recorded).toBe(false);
    expect(dataOf(downloadSchema, runs.download).complete).toBe(true);
  });
});

describe('analysis as part of the execution', () => {
  test('3.13 the watch ends only after analysis has ended and its stage is completed, for a passing and a failing run', () => {
    const outcome = (watch: CliResult) => {
      const execution = dataOf(watchSchema, watch).execution;
      if (execution === null) {
        throw new Error('The watch read no execution.');
      }
      const events = progressOf(watch);
      return {
        // The trials finished while the watch kept going: it waited for analysis.
        watchedPastTrials: events.some(
          (event) => event.stage === 'analysis' && event.stages.trials.state === 'completed',
        ),
        lastEvent: events.at(-1)?.stage,
        stage: execution.stage,
        analysis: execution.stages.analysis.state,
        failure: execution.failure?.code,
      };
    };
    const done = {
      watchedPastTrials: true,
      lastEvent: 'done',
      stage: 'done',
      analysis: 'completed',
      failure: undefined,
    };
    expect({ passing: outcome(mainWatch), failing: outcome(failingWatch) }).toStrictEqual({
      passing: done,
      failing: done,
    });
  });

  test('evidence too large for the analyst fails the analysis and says what to do', async () => {
    const evaluation = await setupCrowdedCanary(stack.account);
    const execution = await executeEval(stack.account, evaluation);
    await watchExecution(stack.account, execution);
    const status = await show(execution);
    expect({
      stages: [status.stages.trials.state, status.stages.analysis.state],
      failure: status.failure?.stage,
    }).toStrictEqual({ stages: ['completed', 'failed'], failure: 'analysis' });
    expect(status.failure?.message).toContain('ANALYSIS_SELECTION_TOO_LARGE');
    expect(status.failure?.message).toContain('outside the workspace');
  });

  test('execution download holds the finished analysis and the current grades', async () => {
    const { run, output } = await downloadEvidence(
      stack.account,
      { evaluation: main, execution: main.execution },
      'analysis',
    );
    const analysis = analysisFileSchema.parse(
      JSON.parse(await readFile(join(output, 'analysis', 'analysis.json'), 'utf8')),
    );
    expect({
      code: run.code,
      data: dataOf(downloadAnalysisSchema, run).analysis_current,
      status: analysis.status,
      // Trial results include each grade; none is missing.
      problems: await evidenceProblems(output),
    }).toStrictEqual({ code: 0, data: true, status: 'completed', problems: [] });
    expect(dataOf(downloadAnalysisSchema, run).analysis_id).toBe(analysis.analysis_id);
  });

  test('3.14 cancel during analysis records only the analysis cancel; trials and grades stay', async () => {
    const evaluation = await setupCanary(stack.account, 'claude-cli-npm');
    cancelled = { ...evaluation, execution: await executeEval(stack.account, evaluation) };
    const seen = await waitFor(
      'analysis to be running',
      async () => {
        const status = await show(cancelled.execution);
        if (status.stage === 'done') {
          throw new Error('The analysis ended before it could be cancelled.');
        }
        return status.analysis?.step === 'running' ? status.analysis : undefined;
      },
      900_000,
    );
    expect(Date.parse(seen.updated_at)).not.toBeNaN();
    const cancel = await cancelExecution(stack.account, cancelled.execution);
    const watch = await watchExecution(stack.account, cancelled.execution);
    const final = dataOf(watchSchema, watch).execution;
    const check = await checkResults(stack.account, cancelled.execution);
    const { run: download, output } = await downloadEvidence(
      stack.account,
      { evaluation: cancelled, execution: cancelled.execution },
      'cancelled',
    );
    expect({
      cancel: cancel.code,
      cancellationRecorded: dataOf(cancelSchema, cancel).cancellation_recorded,
      analysisCancelRequested: dataOf(cancelSchema, cancel).analysis_cancel_requested,
      watch: watch.code,
      stages: [final?.stages.trials.state, final?.stages.analysis.state],
      step: final?.analysis?.step,
      check: check.code,
      verdict: resultsVerdict(check),
      download: [download.code, dataOf(downloadSchema, download).complete],
      problems: await evidenceProblems(output),
    }).toStrictEqual({
      cancel: 0,
      cancellationRecorded: false,
      analysisCancelRequested: true,
      watch: 0,
      stages: ['completed', 'cancelled'],
      step: null,
      check: 0,
      verdict: 'passed',
      download: [0, true],
      problems: [],
    });
    expect(cancel.envelope.next).toContain('execution show');
  });

  test('3.15 grade --dry-run says a real request starts one analysis that calls a model, and starts nothing', async () => {
    const before = await show(cancelled.execution);
    const run = await malm(stack.account, [
      'execution',
      'grade',
      '--evaluation',
      cancelled.id,
      '--execution',
      cancelled.execution,
      '--dry-run',
    ]);
    expect({
      code: run.code,
      data: dataOf(savedPreviewSchema, run).task_reruns,
      after: await show(cancelled.execution),
    }).toStrictEqual({ code: 0, data: false, after: before });
    expect(run.envelope.next).toContain('starts one analysis that calls a model');
  });

  test('3.16 a regrade labels the earlier analysis report until the new one is ready', async () => {
    const target = { evaluation: cancelled.id, execution: cancelled.execution };
    // The first regrade follows a cancelled analysis, so no earlier report exists yet.
    const first = await regrade(stack.account, target);
    const firstWatch = await watchExecution(stack.account, target.execution, {
      request: first.request,
    });
    const firstReport = await analysisReport(stack.account, target.execution);
    // The second regrade has a finished report to label while its own analysis runs.
    const second = await regrade(stack.account, target);
    await waitFor(
      'the regrade analysis to be running',
      async () => {
        const status = await show(target.execution);
        if (status.stage === 'done') {
          throw new Error('The regrade analysis ended before the label could be read.');
        }
        return status.stages.analysis.state === 'running' ? true : undefined;
      },
      900_000,
    );
    const during = await analysisReport(stack.account, target.execution);
    const secondWatch = await watchExecution(stack.account, target.execution, {
      request: second.request,
    });
    const after = await analysisReport(stack.account, target.execution);
    const download = await downloadEvidence(
      stack.account,
      { evaluation: cancelled, execution: cancelled.execution },
      'regrade',
    );
    expect({
      codes: [first.code, firstWatch.code, second.code, secondWatch.code],
      first: [...settledStages(firstWatch), firstReport.report_current],
      during: during.report_current,
      after: [after.state, after.report_current, after.id === firstReport.id],
      download: dataOf(downloadAnalysisSchema, download.run).analysis_current,
    }).toStrictEqual({
      codes: [0, 0, 0, 0],
      first: ['done', 'completed', true],
      during: false,
      after: ['completed', true, false],
      download: true,
    });
  });
});

describe('3.17 the envelope of every command', () => {
  test('each success names its next step', async () => {
    const download = await downloadEvidence(
      stack.account,
      { evaluation: cancelled, execution: cancelled.execution },
      'envelope',
    );
    const runs: Record<string, CliResult> = {
      'eval setup': main.setup,
      'eval execute --dry-run': (await dryRunEval(stack.account, main)).run,
      'execution show': await malm(stack.account, ['execution', 'show', main.execution]),
      'execution show --watch': mainWatch,
      'execution results': await malm(stack.account, ['execution', 'results', main.execution]),
      'execution cancel': await malm(stack.account, ['execution', 'cancel', main.execution]),
      'execution grade --dry-run': await malm(stack.account, [
        'execution',
        'grade',
        '--evaluation',
        main.id,
        '--execution',
        main.execution,
        '--dry-run',
      ]),
      'execution rerun --dry-run': await malm(stack.account, [
        'execution',
        'rerun',
        '--evaluation',
        main.id,
        '--execution',
        main.execution,
        '--dry-run',
      ]),
      'execution download': download.run,
    };
    const broken = Object.entries(runs)
      .filter(([, run]) => !successEnvelopeSchema.safeParse(run.envelope).success)
      .map(([command]) => command);
    expect(broken).toStrictEqual([]);
  });

  test('each failure has a code, a hint and a retry flag', async () => {
    const directory = await scratchDirectory('malm-black-box-envelope-failure-');
    const output = join(directory, 'download');
    const evaluation = ['--evaluation', main.id, '--execution', noExecution];
    const failures: Record<string, [CliResult, string]> = {
      'eval setup': [
        await malm(stack.account, ['eval', 'setup', '--config', './missing/eval.json'], {
          cwd: directory,
        }),
        'EVAL_CONFIG_MISSING',
      ],
      'eval execute': [
        await malm(stack.account, ['eval', 'execute', '--evaluation', noExecution, '--dry-run']),
        'NOT_FOUND',
      ],
      'execution show': [
        await malm(stack.account, ['execution', 'show', noExecution]),
        'NOT_FOUND',
      ],
      'execution show --watch': [
        await malm(stack.account, ['execution', 'show', noExecution, '--watch', '--timeout', '5']),
        'NOT_FOUND',
      ],
      'execution results': [
        await malm(stack.account, ['execution', 'results', noExecution, '--check']),
        'NOT_FOUND',
      ],
      'execution cancel': [
        await malm(stack.account, ['execution', 'cancel', noExecution]),
        'EXECUTION_UNAVAILABLE',
      ],
      'execution grade': [
        await malm(stack.account, ['execution', 'grade', ...evaluation, '--dry-run']),
        'NOT_FOUND',
      ],
      'execution rerun': [
        await malm(stack.account, ['execution', 'rerun', ...evaluation, '--dry-run']),
        'NOT_FOUND',
      ],
      'execution download': [
        await malm(stack.account, ['execution', 'download', noExecution, '--output', output]),
        'NOT_FOUND',
      ],
    };
    const problems = Object.entries(failures).flatMap(([command, [run, code]]) => {
      const shape = failureEnvelopeSchema.safeParse(run.envelope);
      return shape.success && shape.data.error.code === code && run.code !== 0
        ? []
        : [`${command}: ${run.envelope.error?.code ?? 'no error'} (exit ${String(run.code)})`];
    });
    expect(problems).toStrictEqual([]);
  });
});
