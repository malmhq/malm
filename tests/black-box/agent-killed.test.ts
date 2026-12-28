/**
 * An agent process killed inside its sandbox, as the memory limit kills it: that
 * trial fails with its cause, and the other trial is still graded. On each coding
 * agent's harness, one agent is killed before it records any step and one kills
 * itself from its own shell after a step.
 */
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, describe, expect, test } from 'vitest';

import { dataOf, malm, repoRoot } from './support/cli.ts';
import {
  executeEval,
  setupDirectory,
  trialSandboxes,
  waitFor,
  watchExecution,
} from './support/runs.ts';
import { scratchDirectory } from './support/scratch.ts';
import { killedResultsSchema, oneScenarioSchema } from './support/shapes.schema.ts';
import {
  addPlaceholderModelSecret,
  addPlaceholderOpenAiSecret,
  startStack,
} from './support/stack.ts';
import type { Stack } from './support/stack.ts';

let stack: Stack | undefined;

afterAll(async () => {
  await stack?.saveLogs();
  await stack?.dispose();
});

const killedCause = 'The agent was killed, likely out of memory (exit code 137).';

const anthropic = { kind: 'api-key', key_env: 'ANTHROPIC_API_KEY' };
const openai = { kind: 'api-key', key_env: 'OPENAI_API_KEY' };
const harnesses = [
  { harness: 'claude', model: 'anthropic/claude-sonnet-5-5', auth: anthropic },
  { harness: 'codex', model: 'openai/gpt-5.5', auth: openai },
  { harness: 'opencode', model: 'anthropic/claude-sonnet-5-5', auth: anthropic },
];

// SIGKILL the coding agent, whichever it is: it writes into the `tee` that keeps its output.
const killAgent = `for tee in /proc/[0-9]*; do
  [ "$(cat $tee/comm)" = tee ] && grep -qa /logs/agent/ $tee/cmdline || continue
  pipe=$(readlink $tee/fd/0)
  for p in /proc/[0-9]*; do
    case "$(cat $p/comm)" in bash|sh) continue;; esac
    [ "$(readlink $p/fd/1)" = "$pipe" ] && kill -9 \${p#/proc/} && echo $p
  done
done 2>/dev/null; true`;

const killFirstAgent = (execution: string) =>
  waitFor(
    'the first agent to start',
    async () => {
      for (const [run, project] of await trialSandboxes()) {
        if (run !== execution) {
          continue;
        }
        const { stdout } = await promisify(execFile)('docker', [
          'exec',
          // Reading another user's file descriptors needs it.
          '--privileged',
          '--user',
          'root',
          `${project}-main-1`,
          'sh',
          '-c',
          killAgent,
        ]);
        if (stdout.trim() !== '') {
          return true;
        }
      }
      return undefined;
    },
    600_000,
  );

const setupKilledEval = async (stacked: Stack, agent: (typeof harnesses)[number]) => {
  const directory = await scratchDirectory('malm-black-box-killed-');
  const canary = oneScenarioSchema.parse(
    JSON.parse(
      await readFile(
        join(repoRoot, 'tests/acceptance/canary/evals/claude-cli-npm/eval.json'),
        'utf8',
      ),
    ),
  );
  const scripted = (id: string, ...commands: string[]) => ({
    id,
    requirements: [{ id: `${id}-budget`, kind: 'call-limit', max_calls: 3 }],
    prompt: commands.map((command) => `fake-run: \`${command}\``).join(' '),
  });
  const config = {
    ...canary,
    agents: { trials: [agent] },
    env: { [agent.auth.key_env]: { kind: 'env', from_env: agent.auth.key_env } },
    scenarios: [
      // Runs first (concurrency 1), so the outside kill can only reach this agent.
      { ...scripted('killed-at-start'), prompt: 'fake-hang' },
      // The command's shell is the agent's child, so this is the agent's own SIGKILL.
      scripted('killed-later', 'semver 1.2.3', 'kill -9 $PPID'),
      scripted('healthy', 'semver 1.2.3'),
    ],
  };
  await writeFile(join(directory, 'eval.json'), JSON.stringify(config));
  return setupDirectory(stacked.account, directory);
};

describe('an agent killed in its sandbox', () => {
  test('server up, with both model secrets', async () => {
    stack = await startStack();
    const model = await addPlaceholderModelSecret(stack.account);
    const other = await addPlaceholderOpenAiSecret(stack.account);
    expect([stack.up.code, model.code, other.code]).toStrictEqual([0, 0, 0]);
  });

  test.for(harnesses)('$harness: only the killed trial fails, with its cause', async (agent) => {
    if (!stack) {
      throw new Error('The server did not start.');
    }
    const evaluation = await setupKilledEval(stack, agent);
    const execution = await executeEval(stack.account, evaluation);
    await killFirstAgent(execution);
    const watched = await watchExecution(stack.account, execution);
    expect(watched.envelope.data).toMatchObject({ execution: { status: 'failed' } });
    const results = await malm(stack.account, ['execution', 'results', execution]);
    const { status, trial_failures, results: document } = dataOf(killedResultsSchema, results);
    expect({
      status,
      causes: trial_failures.map((failure) => failure.message),
      trials: document.execution.trials.map((trial) => ({
        scenario_id: trial.scenario_id,
        execution_status: trial.execution_status,
        result: trial.result,
      })),
    }).toMatchObject({
      status: 'failed',
      causes: [killedCause, killedCause],
      trials: [
        { scenario_id: 'killed-at-start', execution_status: 'failed', result: 'error' },
        { scenario_id: 'killed-later', execution_status: 'failed', result: 'error' },
        { scenario_id: 'healthy', execution_status: 'completed', result: 'passed' },
      ],
    });
  });
});
