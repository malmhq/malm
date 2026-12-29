/**
 * The malm-on-malm real-use eval without a model or Malm Cloud: seed its evaluation and finished
 * run on a throwaway server, sign in as a trial does with the eval's own setup command, then do
 * the four things its scenarios ask. The fake model plays the seeded agent.
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

import { afterAll, afterEach, describe, expect, test } from 'vitest';

import { dataOf, malm, repoRoot } from './support/cli.ts';
import type { Account } from './support/cli.ts';
import { scratchDirectory } from './support/scratch.ts';
import { checkResults, executeEval, setupDirectory, watchExecution } from './support/runs.ts';
import type { Eval } from './support/runs.ts';
import {
  publishedSchema,
  rerunSchema,
  seedSchema,
  signInSchema,
  trialPageSchema,
} from './support/shapes.schema.ts';
import { addPlaceholderModelSecret, startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

const run = promisify(execFile);
const realUse = join(repoRoot, 'tests/acceptance/malm-on-malm/real-use');
const product = join(repoRoot, 'tests/acceptance/malm-on-malm/one-prompt-product');

/** What the real agent's prompts make it do, as the fake model's script. */
const script: Record<string, string> = {
  'add-item': 'fake-run: `jot add "Buy milk"` fake-run: `jot list`',
  'remove-item': 'fake-run: `jot add "Buy milk"` fake-run: `jot remove 1`',
};

let stack: Stack;
let started = false;
let seeded: Eval;
let finished = '';
let trial: Account;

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

const seed = async () => {
  const directory = await scratchDirectory('malm-black-box-jot-');
  await run('npm', ['pack', '--silent', '--pack-destination', directory, product]);
  const config = seedSchema.parse(
    JSON.parse(await readFile(join(realUse, 'seed/eval.json'), 'utf8')),
  );
  await writeFile(
    join(directory, 'eval.json'),
    JSON.stringify({
      ...config,
      agents: {
        trials: [
          {
            harness: 'claude',
            model: 'anthropic/claude-sonnet-5-5',
            auth: { kind: 'api-key', key_env: 'ANTHROPIC_API_KEY' },
          },
        ],
      },
      env: { ANTHROPIC_API_KEY: { kind: 'env', from_env: 'ANTHROPIC_API_KEY' } },
      scenarios: config.scenarios.map((scenario) => ({ ...scenario, prompt: script[scenario.id] })),
    }),
  );
  return setupDirectory(stack.account, directory);
};

/** Run the eval's setup command as the sandbox does, with a trial home in place of /home/malm. */
const signInTrial = async () => {
  const config = signInSchema.parse(JSON.parse(await readFile(join(realUse, 'eval.json'), 'utf8')));
  const [keyName = ''] = Object.keys(config.env);
  const home = await scratchDirectory('malm-black-box-trial-');
  const bin = join(home, 'bin');
  await mkdir(bin);
  await writeFile(
    join(bin, 'malm'),
    `#!/bin/sh\nexec "${process.execPath}" "${join(repoRoot, 'apps/cli/dist/index.js')}" "$@"\n`,
  );
  // Only root can give the files to the agent's user.
  await writeFile(join(bin, 'chown'), '#!/bin/sh\n');
  await chmod(join(bin, 'malm'), 0o755);
  await chmod(join(bin, 'chown'), 0o755);
  const command = config.setup[0]
    .replaceAll('/home/malm', home)
    .replace('https://api.malmhq.com', `${stack.account.origin} --allow-loopback-http`);
  const { stdout, stderr } = await run('/bin/sh', ['-euc', command], {
    env: { PATH: `${bin}:${process.env['PATH'] ?? ''}`, [keyName]: stack.account.apiKey ?? '' },
  });
  // The setup log is part of the trial record.
  expect(`${stdout}${stderr}`).not.toContain(stack.account.apiKey);
  return { home: join(home, '.malm'), project: stack.account.project, origin: '', apiKey: null };
};

const trialsOf = async (execution: string) =>
  dataOf(trialPageSchema, await malm(trial, ['execution', 'trials', execution])).items;

describe('malm-on-malm real use', () => {
  test('seeds jot with one passed and one failed trial', async () => {
    stack = await startStack();
    started = true;
    expect((await addPlaceholderModelSecret(stack.account)).code).toBe(0);
    seeded = await seed();
    finished = await executeEval(stack.account, seeded);
    await watchExecution(stack.account, finished);
    expect((await checkResults(stack.account, finished)).code).toBe(2);
  });

  test('a trial is signed in by the setup command alone', async () => {
    trial = await signInTrial();
    const list = await malm(trial, ['eval', 'list']);
    expect({ code: list.code, found: list.stdout.includes(seeded.id) }).toStrictEqual({
      code: 0,
      found: true,
    });
  });

  test('runs the eval and reads the result', async () => {
    const execution = await executeEval(trial, { ...seeded, directory: trial.home });
    await watchExecution(trial, execution);
    expect((await checkResults(trial, execution)).code).toBe(2);
  });

  test('reads why the trial failed', async () => {
    const results = await malm(trial, ['execution', 'results', finished]);
    expect({ code: results.code, names: results.stdout.includes('remove-item') }).toStrictEqual({
      code: 0,
      names: true,
    });
  });

  test('publishes the run for someone with no account', async () => {
    const published = await malm(trial, ['execution', 'publish', finished, '--yes']);
    const { public_address: address } = dataOf(publishedSchema, published);
    await expect
      .poll(async () => (await fetch(address)).status, { timeout: 120_000, interval: 3000 })
      .toBe(200);
  });

  test('reruns only the failed trial', async () => {
    const failed = (await trialsOf(finished)).filter(
      (entry) => entry.scenario_id === 'remove-item',
    );
    expect(failed).toHaveLength(1);
    const rerun = await malm(trial, [
      'execution',
      'rerun',
      '--evaluation',
      seeded.id,
      '--execution',
      finished,
      '--trial',
      failed[0]?.trial_id ?? '',
    ]);
    const request = dataOf(rerunSchema, rerun).execution.request_id;
    await watchExecution(trial, finished, { request });
    expect((await checkResults(trial, finished)).code).toBe(2);
  });
});
