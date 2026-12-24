/**
 * The GitHub Action's script against a real server: run, wait, base comparison, timeout and
 * cancel. GitHub is a fake `gh` that keeps the comment. `.github/scripts/test-github-action.sh`
 * covers the comment text and the rules.
 */
import { spawn } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';

import { dataOf, malm, repoRoot } from './support/cli.ts';
import { packTarball } from './support/packages.ts';
import { setupCanary, setupWaitingCanary, waitFor } from './support/runs.ts';
import type { Eval } from './support/runs.ts';
import { scratchDirectory } from './support/scratch.ts';
import { executeSchema, executionListSchema, showSchema } from './support/shapes.schema.ts';
import { addPlaceholderModelSecret, startStack } from './support/stack.ts';
import type { Stack } from './support/stack.ts';

const script = join(repoRoot, 'action/run.sh');

let stack: Stack;
let started = false;
let tools = '';

// `malm` is the built CLI, pinned to this server; `gh` keeps the last comment written.
const fakeTools = async () => {
  const directory = await scratchDirectory('malm-black-box-action-');
  const cli = join(repoRoot, 'apps/cli/dist/index.js');
  await writeFile(
    join(directory, 'malm'),
    `#!/usr/bin/env bash
case "$MALM_API_ORIGIN" in http://127.0.0.1:*) ;; *) exit 97 ;; esac
exec "${process.execPath}" "${cli}" --api-origin "$MALM_API_ORIGIN" --allow-loopback-http "$@"
`,
  );
  await writeFile(
    join(directory, 'gh'),
    `#!/usr/bin/env bash
case "$*" in
  *'-X POST'* | *'-X PATCH'*) jq -r .body > "$STATE_DIR/comment.md" ;;
  *) echo '[]' ;;
esac
`,
  );
  await Promise.all(['malm', 'gh'].map((name) => chmod(join(directory, name), 0o755)));
  return directory;
};

type Job = { readonly state: string; readonly env: NodeJS.ProcessEnv };

/** One job of a pull request into `main`. */
const job = async (evaluation: Eval, settings: NodeJS.ProcessEnv = {}): Promise<Job> => {
  const state = await scratchDirectory('malm-black-box-job-');
  await mkdir(state, { recursive: true });
  const event = join(state, 'event.json');
  const repo = { full_name: 'acme/app' };
  await writeFile(
    event,
    JSON.stringify({
      pull_request: {
        number: 7,
        head: { ref: 'feature', sha: 'b'.repeat(40), repo },
        base: { repo },
      },
    }),
  );
  return {
    state,
    env: {
      PATH: `${tools}:${process.env['PATH'] ?? ''}`,
      HOME: state,
      STATE_DIR: state,
      MALM_API_ORIGIN: stack.account.origin,
      MALM_API_KEY: stack.account.apiKey ?? '',
      EVALUATION: evaluation.id,
      PACKAGE: '',
      PACKAGE_FILE: '',
      MCP_URL: '',
      TIMEOUT_MINUTES: '15',
      BASE_BRANCH: 'main',
      MIN_PASS_RATE: '',
      MAX_DROP: '',
      WEB_URL: '',
      GH_TOKEN: 'unused',
      GITHUB_ACTIONS: 'true',
      GITHUB_EVENT_NAME: 'pull_request',
      GITHUB_EVENT_PATH: event,
      GITHUB_HEAD_REF: 'feature',
      GITHUB_REPOSITORY: 'acme/app',
      GITHUB_OUTPUT: join(state, 'output'),
      ...settings,
    },
  };
};

const startStep = (current: Job, step: string, cwd?: string) => {
  // Its own process group, so a test can end the step as a cancelled job does.
  const child = spawn(script, [step], { cwd, env: current.env, detached: true });
  let output = '';
  child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
  child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
  const ended = new Promise<{ code: number | null; output: string }>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => {
      resolve({ code, output });
    });
  });
  return { pid: child.pid, ended };
};

const step = (current: Job, name: string, cwd?: string) => startStep(current, name, cwd).ended;

const read = (current: Job, file: string) => readFile(join(current.state, file), 'utf8');

const statusOf = async (execution: string) =>
  dataOf(showSchema, await malm(stack.account, ['execution', 'show', execution])).status;

const outputsOf = async (current: Job) => {
  const text = await read(current, 'output');
  const parsed: unknown = JSON.parse(/^json=(.*)$/mu.exec(text)?.[1] ?? 'null');
  return parsed;
};

beforeAll(async () => {
  stack = await startStack();
  started = true;
  tools = await fakeTools();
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

describe('GitHub Action script', () => {
  test('runs another build, waits and comments its numbers beside the base run', async () => {
    const evaluation = await setupCanary(stack.account, 'claude-cli-npm');
    const base = dataOf(
      executeSchema,
      await malm(
        stack.account,
        ['eval', 'execute', '--evaluation', evaluation.id, '--branch', 'main'],
        { cwd: evaluation.directory },
      ),
    ).execution.execution_id;
    await malm(stack.account, ['execution', 'show', base, '--watch', '--interval', '3'], {
      timeoutMs: 900_000,
    });

    const current = await job(evaluation, { PACKAGE: 'npm:semver@7.8.4', MAX_DROP: '0' });
    const run = await step(current, 'run');
    expect(run.code, run.output).toBe(0);
    const report = await step(current, 'report');
    expect(report.code, report.output).toBe(0);

    const execution = (await read(current, 'execution-id')).trim();
    const counts = { passed: 1, failed: 0, no_verdict: 0, total: 1, pass_rate: 100 };
    expect(await outputsOf(current)).toStrictEqual({
      execution_id: execution,
      report_url: `${stack.account.origin}/executions/${execution}`,
      base_branch: 'main',
      now: counts,
      base: { execution_id: base, ...counts },
      results: [expect.objectContaining({ agent: 'claude', base: counts, now: counts })],
      failed_rules: [],
    });
    const comment = await read(current, 'comment.md');
    expect(comment).toContain('| Base (`main`) | Now |');
    expect(comment).toContain('| **Total** |  | 1/1 | 1/1 |');
  });

  test('uploads a packed package named from the job directory', async () => {
    const evaluation = await setupCanary(stack.account, 'claude-cli-npm');
    const checkout = await scratchDirectory('malm-black-box-checkout-');
    const current = await job(evaluation, {
      PACKAGE_FILE: await packTarball(checkout, '2.0.0-rc.1'),
    });
    const run = await step(current, 'run', checkout);
    expect(run.code, run.output).toBe(0);
    const report = await step(current, 'report');
    expect(report.code, report.output).toBe(0);
    const execution = (await read(current, 'execution-id')).trim();
    const list = dataOf(executionListSchema, await malm(stack.account, ['execution', 'list']));
    expect(list.items.find((item) => item.id === execution)?.product_version).toBe('2.0.0-rc.1');
    expect(await outputsOf(current)).toMatchObject({ now: { passed: 1, total: 1 } });
  });

  test('a run past the timeout is cancelled and the job fails', async () => {
    const evaluation = await setupWaitingCanary(stack.account);
    const current = await job(evaluation, { TIMEOUT_MINUTES: '0.3' });
    const run = await step(current, 'run');
    expect(run.code, run.output).toBe(0);
    const execution = (await read(current, 'execution-id')).trim();
    await waitFor(
      'the run to be cancelled',
      async () => ((await statusOf(execution)) === 'cancelled' ? true : undefined),
      120_000,
    );
    const report = await step(current, 'report');
    expect(report.code, report.output).toBe(1);
    expect(await read(current, 'comment.md')).toContain('could not be started or finished');
  });

  test('a cancelled job cancels its run', async () => {
    const evaluation = await setupWaitingCanary(stack.account);
    const current = await job(evaluation);
    const run = startStep(current, 'run');
    const execution = await waitFor(
      'the run to start',
      async () => (await read(current, 'execution-id').catch(() => '')).trim() || undefined,
      300_000,
    );
    // GitHub ends the step's processes, then runs the `always()` step.
    process.kill(-(run.pid ?? 0), 'SIGKILL');
    await run.ended;
    const cancel = await step(current, 'cancel');
    expect(cancel.code, cancel.output).toBe(0);
    await waitFor(
      'the run to be cancelled',
      async () => ((await statusOf(execution)) === 'cancelled' ? true : undefined),
      120_000,
    );
  });
});
