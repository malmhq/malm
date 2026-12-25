/**
 * #809: the hosted API moves ahead of the CLI people have installed. A server built
 * from this checkout runs one eval driven by the latest CLI on npm.
 */
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { afterAll, expect, test } from 'vitest';

import { scratchDirectory } from './support/scratch.ts';
import {
  checkResults,
  downloadEvidence,
  evidenceProblems,
  executeEval,
  resultsVerdict,
  setupCanary,
  watchExecution,
} from './support/runs.ts';
import { addPlaceholderModelSecret, startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

const exec = promisify(execFile);

let stack: Stack | undefined;

afterAll(async () => {
  await stack?.dispose();
});

/** The published CLI, with a home of its own so it never touches the developer's Skills. */
const releasedCli = async () => {
  const prefix = await scratchDirectory('malm-black-box-released-');
  const home = await scratchDirectory('malm-black-box-released-home-');
  await exec(
    'npm',
    ['install', '--prefix', prefix, '--ignore-scripts', '--no-audit', '@malmhq/malm@latest'],
    { timeout: 240_000 },
  );
  return {
    bin: join(prefix, 'node_modules/@malmhq/malm/dist/index.js'),
    env: { HOME: home, USERPROFILE: home },
  };
};

test('the latest released CLI runs an eval on a server built from this checkout', async () => {
  stack = await startStack();
  const account = { ...stack.account, ...(await releasedCli()) };
  try {
    const secret = await addPlaceholderModelSecret(account);
    expect(secret.envelope).toMatchObject({ ok: true });
    const evaluation = await setupCanary(account, 'claude-cli-npm');
    const execution = await executeEval(account, evaluation);
    const watch = await watchExecution(account, execution);
    const check = await checkResults(account, execution);
    const download = await downloadEvidence(account, { evaluation, execution }, 'released');
    expect({
      watch: watch.code,
      check: check.code,
      verdict: resultsVerdict(check),
      download: download.run.code,
      evidence: await evidenceProblems(download.output),
    }).toStrictEqual({ watch: 0, check: 0, verdict: 'passed', download: 0, evidence: [] });
  } catch (error) {
    await stack.saveLogs();
    throw error;
  }
});
