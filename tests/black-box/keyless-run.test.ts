/**
 * Group 1 of #464: one keyless run from `server up` to `server down`. The fake
 * model answers the agent, so no model key exists anywhere. Each test judges
 * only what a user sees: exit code, the JSON envelope and files on disk.
 * The tests share one server and run in order.
 */
import { afterAll, describe, expect, test } from 'vitest';

import { dataOf, malm } from './support/cli.ts';
import {
  checkResults,
  downloadEvidence,
  evidenceProblems,
  executeEval,
  resultsVerdict,
  serverLeftovers,
  setupCanary,
  watchExecution,
} from './support/runs.ts';
import type { Eval } from './support/runs.ts';
import {
  downloadSchema,
  serverDownSchema,
  serverStatusSchema,
  setupSchema,
} from './support/shapes.schema.ts';
import { addPlaceholderModelSecret, startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

let stack: Stack;
// startStack cleans up after itself when the server never comes up.
let started = false;
let passing: { evaluation: Eval; execution: string };

afterAll(async () => {
  if (started) {
    await stack.dispose();
  }
});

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
    expect({
      code: evaluation.setup.code,
      ok: evaluation.setup.envelope.ok,
      evaluationId: dataOf(setupSchema, evaluation.setup).evaluation_id,
    }).toStrictEqual({ code: 0, ok: true, evaluationId: evaluation.id });
    expect(evaluation.setup.envelope.next).toContain('eval execute');
    passing = { evaluation, execution: '' };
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

  test('1.5 a call-limit eval fails on purpose: check exits 2, not 3', async () => {
    const evaluation = await setupCanary(stack.account, 'claude-fail-call-limit');
    const execution = await executeEval(stack.account, evaluation);
    const watch = await watchExecution(stack.account, execution);
    const check = await checkResults(stack.account, execution);
    expect({
      watch: watch.code,
      check: check.code,
      verdict: resultsVerdict(check),
    }).toStrictEqual({ watch: 2, check: 2, verdict: 'failed' });
  });

  test('1.7 download of the passing run is complete and holds every recorded file', async () => {
    const { run, output } = await downloadEvidence(stack.account, passing, 'passing');
    expect({
      code: run.code,
      complete: dataOf(downloadSchema, run).complete,
      problems: await evidenceProblems(output),
    }).toStrictEqual({ code: 0, complete: true, problems: [] });
  });

  test('1.14 server down removes the server and leaves no Malm containers or volumes', async () => {
    const down = await malm(stack.account, ['server', 'down'], { timeoutMs: 300_000 });
    expect({
      code: down.code,
      removed: dataOf(serverDownSchema, down).removed,
      leftovers: await serverLeftovers(),
    }).toStrictEqual({ code: 0, removed: true, leftovers: [] });
  });
});
