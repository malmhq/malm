/**
 * Group 1 of #464: one keyless run from `server up` to `server down`. The fake
 * model answers the agent, so no model key exists anywhere. Each test asserts
 * only what a user sees: exit code, the JSON envelope and files on disk.
 * The tests share one server and run in order.
 *
 * The analyst reaches the fake too, so analysis completes keyless; the flow
 * tests in cli-flows.test.ts assert on it.
 */
import { appendFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, afterEach, describe, expect, test } from 'vitest';

import { dataOf, malm } from './support/cli.ts';
import { buildWheel, packTarball } from './support/packages.ts';
import { scratchDirectory } from './support/scratch.ts';
import {
  attemptsIn,
  cancelExecution,
  checkResults,
  crashController,
  downloadEvidence,
  dryRunEval,
  evidenceProblems,
  executeEval,
  setupDirectory,
  writeSourced,
  firstTrialRecord,
  leftoverContainers,
  removeExecutionContainers,
  rerunExecution,
  executionContainers,
  otherServerContainer,
  resultsVerdict,
  serverLeftovers,
  setupCallCountCanary,
  setupCanary,
  setupHeldExpectationCanary,
  setupReviewedCanary,
  setupVenvCanary,
  setupWaitingCanary,
  trialSandboxes,
  waitFor,
  waitForTrialRunning,
  watchExecution,
} from './support/runs.ts';
import type { Eval } from './support/runs.ts';
import {
  callCountsSchema,
  cancelledShowSchema,
  claimTimesSchema,
  downloadSchema,
  evaluationShowSchema,
  executeSchema,
  executionListSchema,
  serverDownSchema,
  serverStatusSchema,
  statusSchema,
  trialTimesSchema,
  logLineSchema,
} from './support/shapes.schema.ts';
import { addPlaceholderModelSecret, startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

type Finished = { evaluation: Eval; execution: string };

let stack: Stack;
// startStack cleans up after itself when the server never comes up.
let started = false;
let passing: Finished;
let failing: Finished;
let passingDownload = '';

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

// 1.11: after every case no trial, reviewer or child container is left.
afterEach(async () => {
  if (started) {
    await waitFor(
      'Malm containers to be gone',
      async () => ((await leftoverContainers()).length === 0 ? true : undefined),
      60_000,
    ).catch(() => undefined);
    expect(await leftoverContainers()).toStrictEqual([]);
  }
});

const finished = async (name: string) => {
  const evaluation = await setupCanary(stack.account, name);
  const execution = await executeEval(stack.account, evaluation);
  await watchExecution(stack.account, execution);
  return { evaluation, execution };
};

describe('keyless end-to-end run', () => {
  test('1.1 server up, then server status reports the API reachable', async () => {
    stack = await startStack();
    started = true;
    const status = await malm(stack.account, ['server', 'status']);
    expect({
      up: stack.up.code,
      status: status.code,
      reachable: dataOf(serverStatusSchema, status).api.reachable,
    }).toStrictEqual({ up: 0, status: 0, reachable: true });
    const secret = await addPlaceholderModelSecret(stack.account);
    expect(secret.code).toBe(0);
  });

  test('1.2 eval setup names eval execute as the next step', async () => {
    const evaluation = await setupCanary(stack.account, 'claude-cli-npm');
    expect(evaluation.setup.code).toBe(0);
    expect(evaluation.setup.envelope.next).toContain('eval execute');
    passing = { evaluation, execution: '' };
  });

  test('1.3 a dry run starts nothing and says what a real run does', async () => {
    const { run, data } = await dryRunEval(stack.account, passing.evaluation);
    expect({
      code: run.code,
      dryRun: data.dry_run,
      trials: data.trial_count,
      execution: data.execution,
      containers: await leftoverContainers(),
    }).toStrictEqual({ code: 0, dryRun: true, trials: 1, execution: undefined, containers: [] });
    expect(run.envelope.next).toContain('Ready: 1 trial(s), no blockers. Start them with malm ');
  });

  test('1.4 a passing eval is watched to the end and graded passed', async () => {
    passing.execution = await executeEval(stack.account, passing.evaluation);
    const watch = await watchExecution(stack.account, passing.execution);
    const check = await checkResults(stack.account, passing.execution);
    expect({
      watch: watch.code,
      check: check.code,
      verdict: resultsVerdict(check),
    }).toStrictEqual({ watch: 0, check: 0, verdict: 'passed' });
  });

  test('1.4b two runs given different builds pass side by side and keep the saved one', async () => {
    const versions = ['7.8.5', '7.8.4'];
    const show = async () =>
      dataOf(
        evaluationShowSchema,
        await malm(stack.account, ['eval', 'show', '--evaluation', passing.evaluation.id]),
      );
    const before = await show();
    const executed = await Promise.all(
      versions.map(async (version) => {
        const run = await malm(stack.account, [
          'eval',
          'execute',
          '--evaluation',
          passing.evaluation.id,
          '--package',
          `npm:semver@${version}`,
        ]);
        return dataOf(executeSchema, run).execution.execution_id;
      }),
    );
    const outcomes = await Promise.all(
      executed.map(async (execution) => ({
        watch: (await watchExecution(stack.account, execution)).code,
      })),
    );
    const list = dataOf(executionListSchema, await malm(stack.account, ['execution', 'list']));
    const recorded = executed.map(
      (execution) => list.items.find((item) => item.id === execution)?.product_version,
    );
    expect({ outcomes, recorded, after: await show() }).toStrictEqual({
      outcomes: [{ watch: 0 }, { watch: 0 }],
      recorded: versions,
      after: before,
    });
  });

  test('1.4c a packed tarball and wheel install in the sandbox and record their versions', async () => {
    const show = async () =>
      dataOf(
        evaluationShowSchema,
        await malm(stack.account, ['eval', 'show', '--evaluation', passing.evaluation.id]),
      );
    const before = await show();
    const directory = await scratchDirectory('malm-black-box-package-');
    // Saved in eval.json: setup uploads the tarball as one of the evaluation's inputs.
    const saved = await packTarball(directory, '1.0.0');
    await writeSourced(directory, { kind: 'package', path: saved, version: '1.0.0' });
    const packed = await setupDirectory(stack.account, directory);
    const savedExecution = await executeEval(stack.account, packed);
    // Given for one run: the npm evaluation's own source stays as it is.
    const files = [
      await packTarball(directory, '2.0.0-rc.1'),
      await buildWheel(directory, '3.0.0+local.1'),
    ];
    const uploaded = await Promise.all(
      files.map(async (file) => {
        const run = await malm(
          stack.account,
          ['eval', 'execute', '--evaluation', passing.evaluation.id, '--package-file', file],
          { cwd: directory },
        );
        return dataOf(executeSchema, run).execution.execution_id;
      }),
    );
    const executed = [savedExecution, ...uploaded];
    const outcomes = await Promise.all(
      executed.map(async (execution) => ({
        watch: (await watchExecution(stack.account, execution)).code,
      })),
    );
    const list = dataOf(executionListSchema, await malm(stack.account, ['execution', 'list']));
    const recorded = executed.map(
      (execution) => list.items.find((item) => item.id === execution)?.product_version,
    );
    // A rerun installs the uploaded file again, from the inputs that run froze.
    const [, execution = ''] = executed;
    const { request } = await rerunExecution(stack.account, {
      evaluation: passing.evaluation,
      execution,
    });
    const rerun = (await watchExecution(stack.account, execution, { request })).code;
    expect({ outcomes, rerun, recorded, after: await show() }).toStrictEqual({
      outcomes: [{ watch: 0 }, { watch: 0 }, { watch: 0 }],
      rerun: 0,
      recorded: ['1.0.0', '2.0.0-rc.1', '3.0.0+local.1'],
      after: before,
    });
  });

  test('1.5 a call-limit eval fails on purpose: check exits 2, not 3', async () => {
    const evaluation = await setupCanary(stack.account, 'claude-fail-call-limit');
    const execution = await executeEval(stack.account, evaluation);
    const watch = await watchExecution(stack.account, execution);
    const check = await checkResults(stack.account, execution);
    failing = { evaluation, execution };
    expect({
      watch: watch.code,
      check: check.code,
      verdict: resultsVerdict(check),
    }).toStrictEqual({ watch: 2, check: 2, verdict: 'failed' });
  });

  test('1.6 an MCP stdio eval passes', async () => {
    const mcp = await finished('claude-mcp-stdio-npm');
    const check = await checkResults(stack.account, mcp.execution);
    expect({ check: check.code, verdict: resultsVerdict(check) }).toStrictEqual({
      check: 0,
      verdict: 'passed',
    });
  });

  test('1.7 download of the passing run is complete and holds every recorded file', async () => {
    const { run, output } = await downloadEvidence(stack.account, passing, 'passing');
    passingDownload = output;
    expect({
      code: run.code,
      complete: dataOf(downloadSchema, run).complete,
      problems: await evidenceProblems(output),
    }).toStrictEqual({ code: 0, complete: true, problems: [] });
  });

  test('1.13 the report of the passing run is titled with the eval and lists its trial as passed', async () => {
    const report = await readFile(join(passingDownload, 'report.html'), 'utf8');
    const title = /<title>([^<]*)<\/title>/u.exec(report)?.[1];
    const trial = /<template id="case-0-0"[\s\S]*?<\/template>/u.exec(report)?.[0] ?? '';
    expect({
      title,
      listsTrial: /data-attempt="[^"]+"/u.test(trial),
      passed: /\bpassed\b/iu.test(trial),
    }).toStrictEqual({
      title: `claude-cli-npm — ${passing.execution}`,
      listsTrial: true,
      passed: true,
    });
    dataOf(trialTimesSchema, await malm(stack.account, ['execution', 'trials', passing.execution]));
  });

  test('1.8 a download into a directory holding a changed file is refused, not called complete', async () => {
    await appendFile(await firstTrialRecord(passingDownload), ' tampered');
    const again = await malm(stack.account, [
      'execution',
      'download',
      passing.execution,
      '--output',
      passingDownload,
    ]);
    expect({
      code: again.code,
      ok: again.envelope.ok,
      error: again.envelope.error?.code,
    }).toStrictEqual({
      code: 1,
      ok: false,
      error: 'DOWNLOAD_INCOMPLETE',
    });
  });

  test('1.12 rerun of the failing run starts a new attempt and the results reflect it', async () => {
    const { run: rerun, request } = await rerunExecution(stack.account, failing);
    const watch = await watchExecution(stack.account, failing.execution, { request });
    const check = await checkResults(stack.account, failing.execution);
    const { output } = await downloadEvidence(stack.account, failing, 'rerun');
    expect({
      rerun: rerun.code,
      watch: watch.code,
      check: check.code,
      verdict: resultsVerdict(check),
      attempts: await attemptsIn(output),
    }).toStrictEqual({
      rerun: 0,
      watch: 2,
      check: 2,
      verdict: 'failed',
      attempts: ['2'],
    });
  });

  test('1.9 cancel while a trial runs settles as cancelled and the watch exits 3', async () => {
    const evaluation = await setupCanary(stack.account, 'claude-cli-npm');
    const execution = await executeEval(stack.account, evaluation);
    await waitForTrialRunning(stack.account, execution);
    const cancel = await cancelExecution(stack.account, execution);
    const watch = await watchExecution(stack.account, execution);
    expect({ cancel: cancel.code, watch: watch.code }).toStrictEqual({ cancel: 0, watch: 3 });
    const shown = await malm(stack.account, ['execution', 'show', execution]);
    dataOf(cancelledShowSchema, shown);
  });

  test('1.10 a controller crash mid-trial still ends in one finished passing trial', async () => {
    const evaluation = await setupCanary(stack.account, 'claude-cli-npm');
    const execution = await executeEval(stack.account, evaluation);
    // A trial container exists only while the trial runs: it is also the crash's target.
    await waitFor('a trial container', async () =>
      (await leftoverContainers()).length > 0 ? true : undefined,
    );
    await crashController(stack.account.project);
    const watch = await watchExecution(stack.account, execution);
    const { output } = await downloadEvidence(stack.account, { evaluation, execution }, 'crash');
    expect({ watch: watch.code, attempts: await attemptsIn(output) }).toStrictEqual({
      watch: 0,
      attempts: ['1'],
    });
  });

  test('1.15 two executions of one eval run side by side, each in its own sandbox', async () => {
    const evaluation = await setupWaitingCanary(stack.account);
    const executions = [
      await executeEval(stack.account, evaluation),
      await executeEval(stack.account, evaluation),
    ];
    const sandboxes = await waitFor('both trial sandboxes at once', async () => {
      const running = await trialSandboxes();
      const own = running.filter(([execution]) => executions.includes(execution));
      return new Set(own.map(([execution]) => execution)).size === 2 ? own : undefined;
    });
    const watches = await Promise.all(
      executions.map((execution) => watchExecution(stack.account, execution)),
    );
    expect({
      projects: new Set(sandboxes.map(([, project]) => project)).size,
      servers: [...new Set(sandboxes.map(([, , server]) => server))],
      watches: watches.map((watch) => watch.code),
    }).toStrictEqual({ projects: 2, servers: [stack.account.project], watches: [0, 0] });
  });

  test('1.16 a review no retry can pass is attempted once and names its cause', async () => {
    const evaluation = await setupHeldExpectationCanary(stack.account);
    const execution = await executeEval(stack.account, evaluation);
    await watchExecution(stack.account, execution);
    const results = await malm(stack.account, ['execution', 'results', execution]);
    const logs = await malm(stack.account, ['server', 'logs', 'controller', '--tail', '100000']);
    const reviews = logs.progress
      .map((event) => logLineSchema.parse(event).line)
      .filter((line) => line.includes(execution) && line.includes('"controller_automatic_review"'));
    const cause = 'The saved expectation contains credential material.';
    expect({
      resultsNameCause: results.stdout.includes(cause),
      attempts: reviews.filter((line) => line.includes('"state":"started"')).length,
      closedForCause: reviews.some(
        (line) => line.includes('"state":"failed"') && line.includes(cause),
      ),
      exhausted: reviews.some((line) => line.includes('CONTROLLER_REVIEW_ATTEMPTS_EXHAUSTED')),
    }).toStrictEqual({
      resultsNameCause: true,
      attempts: 1,
      closedForCause: true,
      exhausted: false,
    });
  });

  test('1.17 a virtual environment and emoji in the workspace still get an analysis', async () => {
    const evaluation = await setupVenvCanary(stack.account);
    const execution = await executeEval(stack.account, evaluation);
    await watchExecution(stack.account, execution);
    const shown = await malm(stack.account, ['execution', 'show', execution]);
    const { stages, failure } = dataOf(statusSchema, shown);
    expect([stages.analysis.state, failure?.message]).toStrictEqual(['completed', undefined]);
  });

  test('1.18 every trial reports both call counts, and no interface call fails a call limit', async () => {
    const evaluation = await setupCallCountCanary(stack.account);
    const execution = await executeEval(stack.account, evaluation);
    await watchExecution(stack.account, execution);
    const results = await malm(stack.account, ['execution', 'results', execution]);
    const counted = new Map(
      dataOf(callCountsSchema, results).results.execution.trials.map((trial) => [
        trial.scenario_id,
        { result: trial.result, tool: trial.facts.actions, interface: trial.interface_calls },
      ]),
    );
    const { output } = await downloadEvidence(stack.account, { evaluation, execution }, 'calls');
    const report = await readFile(join(output, 'report.html'), 'utf8');
    // One hidden template per scenario cell, in the order the scenarios are configured.
    const shown = [...report.matchAll(/<template id="case-\d-0"[\s\S]*?<\/template>/gu)].map(
      ([trial]) =>
        ['Tool calls', 'Interface calls'].map(
          (label) => new RegExp(`<dt>${label}</dt><dd>(.*?)</dd>`, 'u').exec(trial)?.[1],
        ),
    );
    expect({ counted: Object.fromEntries(counted), shown }).toStrictEqual({
      counted: {
        'uses-product': {
          result: 'passed',
          tool: 2,
          interface: { confirmed_calls: 1, coverage: 'complete' },
        },
        // Within its limit, but it never used the product.
        'ignores-product': {
          result: 'failed',
          tool: 1,
          interface: { confirmed_calls: 0, coverage: 'complete' },
        },
      },
      shown: [
        ['2', '1'],
        ['1', '0'],
      ],
    });
  });

  test('1.19 results say when the trial and its review took a slot, before each started', async () => {
    const evaluation = await setupReviewedCanary(stack.account);
    const execution = await executeEval(stack.account, evaluation);
    await watchExecution(stack.account, execution);
    const results = await malm(stack.account, ['execution', 'results', execution]);
    const [trial] = dataOf(claimTimesSchema, results).results.execution.trials;
    expect.assert(trial);
    expect({
      trial: Date.parse(trial.claimed_at) <= Date.parse(trial.started_at),
      review: Date.parse(trial.judging.claimed_at) <= Date.parse(trial.judging.started_at),
    }).toStrictEqual({ trial: true, review: true });
  });

  test('1.20 a review claimed again after a controller crash reports the later claim', async () => {
    const evaluation = await setupReviewedCanary(stack.account);
    const execution = await executeEval(stack.account, evaluation);
    await waitFor('a reviewer container', async () => {
      const running = await executionContainers(stack.account.project, execution);
      return running.some((name) => name.startsWith('malm-reviewer-')) ? true : undefined;
    });
    const crashed = Date.now();
    await crashController(stack.account.project);
    await watchExecution(stack.account, execution);
    // A crashed controller leaves its local reviewer behind until `server down`.
    await removeExecutionContainers(stack.account.project, execution);
    const results = await malm(stack.account, ['execution', 'results', execution]);
    const [trial] = dataOf(claimTimesSchema, results).results.execution.trials;
    expect.assert(trial);
    expect({
      again: Date.parse(trial.judging.claimed_at) > crashed,
      beforeStart: Date.parse(trial.judging.claimed_at) <= Date.parse(trial.judging.started_at),
    }).toStrictEqual({ again: true, beforeStart: true });
  });

  test('1.14 server down removes the server and leaves no Malm containers or volumes', async () => {
    // Positive control: the filter finds the server's containers before they are removed.
    expect((await serverLeftovers(stack.account.project)).length).toBeGreaterThan(0);
    const other = await otherServerContainer();
    const down = await malm(stack.account, ['server', 'down'], { timeoutMs: 300_000 });
    // Removed here, before the after-each check that no run container is left.
    const otherServerKept = await other.exists();
    await other.remove();
    expect({
      otherServerKept,
      code: down.code,
      removed: dataOf(serverDownSchema, down).removed,
      leftovers: await serverLeftovers(stack.account.project),
    }).toStrictEqual({ otherServerKept: true, code: 0, removed: true, leftovers: [] });
  });
});
