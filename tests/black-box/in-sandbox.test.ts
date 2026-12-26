/**
 * Group 2a of #464: what runs inside the sandbox. The fake model drives each
 * agent, so no model key exists anywhere. Each test asserts only what a user
 * sees: the graded verdict, the exit codes and the downloaded evidence.
 * The tests share one server and run in order, one execution at a time: two
 * executions at once name their trial containers alike and collide.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, afterEach, describe, expect, test } from 'vitest';

import { dataOf, malm } from './support/cli.ts';
import type { CliResult } from './support/cli.ts';
import {
  checkResults,
  downloadEvidence,
  evidenceProblems,
  executeEval,
  executeSelectedTrials,
  leftoverContainers,
  resultsVerdict,
  serverLeftovers,
  setupCanary,
  waitFor,
  watchExecution,
} from './support/runs.ts';
import type { Eval } from './support/runs.ts';
import {
  addTrialSecret,
  controllerLog,
  copyEval,
  filesContaining,
  recordedSecrets,
  setupSandboxEval,
  trialSecretName,
  trialSecretValue,
  useDownloadedJq,
  useLocalJq,
  usePluginFolder,
  useSkippedAgentMatrix,
} from './support/sandbox.ts';
import { serverDownSchema, showSchema, uploadSchema } from './support/shapes.schema.ts';
import {
  addPlaceholderModelSecret,
  addPlaceholderOpenAiSecret,
  startStack,
} from './support/stack.ts';
import type { Stack } from './support/stack.ts';

let stack: Stack;
// startStack cleans up after itself when the server never comes up.
let started = false;
let secretExecution: { evaluation: Eval; execution: string };

afterEach(async ({ task }) => {
  if (!started) {
    return;
  }
  // No trial, reviewer or child container may outlive its test.
  await waitFor(
    'Malm containers to be gone',
    async () => ((await leftoverContainers()).length === 0 ? true : undefined),
    60_000,
  ).catch(() => undefined);
  const leftover = await leftoverContainers();
  // A leftover alone fails the test after its body passed; the server logs say which run owns it.
  if (task.result?.state === 'fail' || leftover.length > 0) {
    await stack.saveLogs();
  }
  expect(leftover).toStrictEqual([]);
});

afterAll(async () => {
  if (started) {
    await stack.dispose();
  }
});

/** Set up and execute `evals/<name>`, wait for the end, and read how it was graded. */
const runEval = async (name: string, prepare?: Parameters<typeof setupSandboxEval>[2]) => {
  const evaluation = await setupSandboxEval(stack.account, name, prepare);
  const execution = await executeEval(stack.account, evaluation);
  const watch = await watchExecution(stack.account, execution);
  const check = await checkResults(stack.account, execution);
  return {
    evaluation,
    execution,
    outcome: { watch: watch.code, check: check.code, verdict: resultsVerdict(check) },
  };
};

const passed = { watch: 0, check: 0, verdict: 'passed' };

/** What the one JSON document of `eval setup` says it uploaded and left out. */
const uploadOf = (setup: CliResult) => {
  const data = dataOf(uploadSchema, setup);
  return {
    otherLines: setup.progress,
    files: data.files.map((file) => file.path),
    skipped: data.skipped,
  };
};

const git = (cwd: string, ...args: string[]) => promisify(execFile)('git', ['-C', cwd, ...args]);

const writeFiles = async (root: string, files: Record<string, string>) => {
  for (const [path, body] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), body);
  }
};

describe('inside the sandbox', () => {
  test('server up, with the model secret and a trial secret stored', async () => {
    stack = await startStack();
    started = true;
    const model = await addPlaceholderModelSecret(stack.account);
    const openai = await addPlaceholderOpenAiSecret(stack.account);
    const secret = await addTrialSecret(stack.account);
    expect({
      up: stack.up.code,
      model: model.code,
      openai: openai.code,
      secret: secret.code,
    }).toStrictEqual({ up: 0, model: 0, openai: 0, secret: 0 });
  });

  test('2a.1 a preparation folder and script are uploaded unlisted and reach the trial', async () => {
    const run = await runEval('setup-script');
    expect(run.outcome).toStrictEqual(passed);
  });

  test('2a.1 a Git folder reaches the trial with what Git keeps and lists what it ignores', async () => {
    const files = {
      '__init__.py': 'init\n',
      'pages/_app.tsx': 'app\n',
      'app/[id]/page.tsx': 'page\n',
      'docs/my notes.md': 'notes\n',
      'src/auth.ts': 'export {};\n',
      '.env.example': 'TOKEN=\n',
      '.gitignore': '.env\n*.local\nnode_modules/\n',
      '.github/workflows/ci.yml': 'on: push\n',
    };
    const run = await runEval('setup-script', async (copy) => {
      await writeFiles(join(copy, 'files'), {
        ...files,
        '.env': 'TOKEN=x\n',
        'prod.env.local': 'TOKEN=x\n',
        'node_modules/dep/index.js': 'x\n',
      });
      const sums = Object.entries(files).map(
        ([path, body]) => `${createHash('sha256').update(body).digest('hex')}  ${path}`,
      );
      await writeFile(join(copy, 'files/expected.sha256'), `${sums.join('\n')}\n`);
      // The trial fails here unless every kept file arrived intact and no ignored one did.
      await writeFile(
        join(copy, 'prepare.sh'),
        'set -e\nsha256sum -c expected.sha256\ntest ! -e .env\ntest ! -e prod.env.local\ncp seed.txt prepared.txt\n',
      );
      await git(copy, 'init', '-q');
      await git(copy, 'add', '.');
      return [];
    });
    const uploaded = [...Object.keys(files), 'expected.sha256', 'seed.txt'];
    expect({ outcome: run.outcome, ...uploadOf(run.evaluation.setup) }).toStrictEqual({
      outcome: passed,
      otherLines: [],
      files: [...uploaded.map((path) => `files/${path}`), 'prepare.sh'].sort(),
      skipped: [
        { path: 'files/.env', reason: 'ignored by Git' },
        { path: 'files/node_modules/', reason: 'ignored by Git' },
        { path: 'files/prod.env.local', reason: 'ignored by Git' },
      ],
    });
  });

  test('2a.1 outside Git setup skips hidden files and lists them', async () => {
    const evaluation = await setupSandboxEval(stack.account, 'setup-script', async (copy) => {
      await writeFiles(join(copy, 'files'), {
        '.cache/state': 'x\n',
        '.tool': 'x\n',
        '.editorconfig': 'root = true\n',
      });
      return [];
    });
    expect(uploadOf(evaluation.setup)).toStrictEqual({
      otherLines: [],
      files: ['files/.editorconfig', 'files/seed.txt', 'prepare.sh'],
      skipped: [
        { path: 'files/.cache/', reason: 'hidden, outside a Git repository' },
        { path: 'files/.tool', reason: 'hidden, outside a Git repository' },
      ],
    });
  });

  test('2a.1 setup refuses a committed env file, key files and a double quote in a name', async () => {
    const refusal = async (files: Record<string, string>) => {
      const directory = await copyEval('setup-script');
      await writeFiles(join(directory, 'files'), files);
      await git(directory, 'init', '-q');
      await git(directory, 'add', '.');
      const run = await malm(stack.account, ['eval', 'setup', '--config', './eval.json'], {
        cwd: directory,
      });
      return {
        error: run.envelope.error?.code,
        named: Object.keys(files).filter((path) =>
          run.envelope.error?.message.includes(`files/${path}`),
        ),
      };
    };
    const secrets = {
      '.env.production': 'TOKEN=x\n',
      'env.local': 'TOKEN=x\n',
      'service-account.json': '{}\n',
      '.docker/config.json': '{}\n',
      'id_rsa copy': 'x\n',
      'id_rsa (1)': 'x\n',
    };
    expect([await refusal(secrets), await refusal({ 'say "hi".txt': 'x\n' })]).toStrictEqual([
      { error: 'INPUT_FORBIDDEN', named: Object.keys(secrets) },
      { error: 'INPUT_PATH_INVALID', named: ['say "hi".txt'] },
    ]);
  });

  test('2a.1 setup stops where a .git exists but Git cannot answer', async () => {
    const stopped = async (broken: boolean, env: NodeJS.ProcessEnv) => {
      const directory = await copyEval('setup-script');
      await git(directory, 'init', '-q');
      if (broken) {
        await writeFile(join(directory, 'files/.git'), 'gitdir: /nowhere\n');
      }
      const run = await malm(stack.account, ['eval', 'setup', '--config', './eval.json'], {
        cwd: directory,
        env,
      });
      // Git versions word a broken .git differently, so look for Malm's own words.
      const cause = broken ? 'Git could not list the files to upload' : 'git is not on PATH';
      return { error: run.envelope.error?.code, told: run.envelope.error?.message.includes(cause) };
    };
    expect([await stopped(true, {}), await stopped(false, { PATH: '/nowhere' })]).toStrictEqual([
      { error: 'INPUT_INVALID', told: true },
      { error: 'INPUT_INVALID', told: true },
    ]);
  });

  test('2a.1 a plugin folder uploads its dist/ although Git ignores it', async () => {
    const evaluation = await setupSandboxEval(stack.account, 'plugin', async (copy) => {
      await writeFiles(copy, { '.gitignore': 'dist/\n', 'plugin/dist/server.js': 'x\n' });
      await git(copy, 'init', '-q');
      return usePluginFolder(copy);
    });
    expect({
      code: evaluation.setup.code,
      uploaded: uploadOf(evaluation.setup).files.includes('plugin/dist/server.js'),
    }).toStrictEqual({ code: 0, uploaded: true });
  });

  test('2a.1 an eval.json setup script file runs as root and reads a file a glob uploaded', async () => {
    const run = await runEval('setup-file', () => Promise.resolve(['data/**']));
    expect(run.outcome).toStrictEqual(passed);
  });

  test('2a.2 a scenario setup script that exits 127 fails the trial and names the cause', async () => {
    const evaluation = await setupSandboxEval(stack.account, 'setup-script-fails', () =>
      Promise.resolve(['prepare.sh']),
    );
    const execution = await executeEval(stack.account, evaluation);
    const watch = await watchExecution(stack.account, execution);
    expect(watch.code).not.toBe(0);
    expect(watch.stdout).toContain('Scenario setup failed');
    expect(watch.stdout).toContain('was not found in the sandbox');
  });

  test('2a.2 a selection that skips the first agent and holds a failing trial ends with results', async () => {
    const evaluation = await setupSandboxEval(
      stack.account,
      'setup-script-fails',
      useSkippedAgentMatrix,
    );
    const execution = await executeSelectedTrials(stack.account, evaluation, [
      'scenario-0-coding-agent-1-repeat-1',
      'scenario-1-coding-agent-1-repeat-1',
    ]);
    const watch = await watchExecution(stack.account, execution);
    // A failed setup leaves the run `unknown`, where the watch exits while analysis still runs.
    await waitFor(
      'the run to end',
      async () => {
        const shown = await malm(stack.account, ['execution', 'show', execution]);
        return dataOf(showSchema, shown).stage === 'done' ? true : undefined;
      },
      600_000,
    );
    const results = await checkResults(stack.account, execution);
    const download = await downloadEvidence(stack.account, { evaluation, execution }, 'subset');
    expect({
      // The failed trial never gets a grade, so the run ends with an incomplete verdict.
      verdict: resultsVerdict(results),
      download: download.run.code,
      conflicts: (await controllerLog(stack.account)).includes('EXECUTION_REPORT_CONFLICT'),
    }).toStrictEqual({ verdict: 'incomplete', download: 0, conflicts: false });
    expect(watch.stdout).toContain('Scenario setup failed');
  });

  test('2a.3 a CLI eval from a downloaded native executable passes on local Docker', async () => {
    const run = await runEval('download-native', useDownloadedJq);
    expect(run.outcome).toStrictEqual(passed);
  });

  test('2a.4 a trial secret delivered as an env value is accepted at setup and the trial sees it', async () => {
    const evaluation = await setupSandboxEval(stack.account, 'trial-secret');
    expect(evaluation.setup.code).toBe(0);
    const execution = await executeEval(stack.account, evaluation);
    const watch = await watchExecution(stack.account, execution);
    const check = await checkResults(stack.account, execution);
    secretExecution = { evaluation, execution };
    // The eval's file requirement holds the sha-256 of the value's digest: only the true value passes.
    expect({ watch: watch.code, check: check.code, verdict: resultsVerdict(check) }).toStrictEqual(
      passed,
    );
  });

  test('2a.5 the secret value is absent from the download; its name, the env entry and the redaction stay', async () => {
    const { run, output } = await downloadEvidence(stack.account, secretExecution, 'secret');
    expect({ code: run.code, problems: await evidenceProblems(output) }).toStrictEqual({
      code: 0,
      problems: [],
    });
    expect({
      value: [
        ...(await filesContaining(output, trialSecretValue)),
        ...(await filesContaining(output, Buffer.from(trialSecretValue).toString('base64'))),
      ],
      // The trial echoed the value; the trace keeps the line with the value taken out.
      redacted: (await filesContaining(output, 'token is [REDACTED]')).length > 0,
      // The record of the run still names the env entry and the secret behind it.
      recordedSecrets: await recordedSecrets(output),
    }).toStrictEqual({
      value: [],
      redacted: true,
      recordedSecrets: { BLACK_BOX_TOKEN: trialSecretName },
    });
  });

  test('2a.6 a Codex trial runs its commands against the fake OpenAI model and passes', async () => {
    expect((await runEval('codex-cli-pypi')).outcome).toStrictEqual(passed);
  });

  test('2a.7 a CLI eval from PyPI passes', async () => {
    expect((await runEval('cli-pypi')).outcome).toStrictEqual(passed);
  });

  test('2a.7 a CLI eval from a local executable passes', async () => {
    expect((await runEval('cli-local', useLocalJq)).outcome).toStrictEqual(passed);
  });

  test('2a.7 an MCP over HTTP eval passes', async () => {
    expect((await runEval('mcp-http')).outcome).toStrictEqual(passed);
  });

  test('2a.7 a plugin eval from an uploaded folder passes', async () => {
    expect((await runEval('plugin', usePluginFolder)).outcome).toStrictEqual(passed);
  });

  test('environment.docker is refused at launch when the sandbox changed to local Docker after submit', async () => {
    const docker = async (...args: string[]) =>
      (await promisify(execFile)('docker', args)).stdout.trim();
    const controller = `${stack.account.project}-controller-1`;
    // The key is never sent: the controller is paused while E2B is the choice.
    const secret = await malm(
      stack.account,
      ['secrets', 'add', 'e2b-fake', '--use', 'sandbox', '--from-env', 'FAKE_E2B_KEY'],
      { env: { FAKE_E2B_KEY: 'placeholder-e2b-key-black-box' } },
    );
    expect(secret.code).toBe(0);
    const evaluation = await setupCanary(stack.account, 'claude-cli-docker');
    const since = new Date().toISOString();
    let execution = '';
    await docker('pause', controller);
    try {
      const chosen = await malm(stack.account, ['sandboxes', 'use', 'e2b', '--secret', 'e2b-fake']);
      expect(chosen.code).toBe(0);
      execution = await executeEval(stack.account, evaluation);
      expect((await malm(stack.account, ['sandboxes', 'use', 'docker'])).code).toBe(0);
    } finally {
      await docker('unpause', controller);
    }
    const watch = await watchExecution(stack.account, execution);
    expect(watch.code).not.toBe(0);
    expect(watch.stdout).toContain('The docker sandbox cannot run Docker inside a trial.');
    // Nothing was started on this machine for it, so no local container limit was touched.
    const created = await docker(
      'events',
      '--since',
      since,
      '--until',
      new Date().toISOString(),
      '--filter',
      'event=create',
      '--format',
      '{{.Actor.Attributes.name}}',
    );
    expect(
      created.split('\n').filter((name) => /^malm-install-check-|__env/u.test(name)),
    ).toStrictEqual([]);
  });

  test('server down removes the server and leaves no Malm containers or volumes', async () => {
    // Positive control: the filter finds the server's containers before they are removed.
    expect((await serverLeftovers(stack.account.project)).length).toBeGreaterThan(0);
    const down = await malm(stack.account, ['server', 'down'], { timeoutMs: 300_000 });
    expect({
      code: down.code,
      removed: dataOf(serverDownSchema, down).removed,
      leftovers: await serverLeftovers(stack.account.project),
    }).toStrictEqual({ code: 0, removed: true, leftovers: [] });
  });
});
