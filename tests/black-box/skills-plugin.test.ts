/**
 * A plugin that is only a Skill: on each coding agent's own harness, loading the
 * Skill is the interface call that a call limit needs. The fake model scripts
 * what each agent does, and the harness records it.
 */
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, afterEach, describe, expect, test } from 'vitest';

import { dataOf, malm } from './support/cli.ts';
import { executeEval, setupDirectory, watchExecution } from './support/runs.ts';
import { copyEval, usePluginFolder } from './support/sandbox.ts';
import { skillResultsSchema } from './support/shapes.schema.ts';
import {
  addPlaceholderModelSecret,
  addPlaceholderOpenAiSecret,
  startStack,
} from './support/stack.ts';
import type { Stack } from './support/stack.ts';

let stack: Stack | undefined;

// With server logs (CI), also keep each attempt's runtime exit and trial logs of a failed case.
afterEach(async ({ task }) => {
  const logs = process.env['MALM_BLACK_BOX_LOGS'];
  if (!stack || !logs || task.result?.state !== 'fail') {
    return;
  }
  const { project, home } = stack.account;
  await mkdir(logs, { recursive: true });
  // One archive: the controller's files are read-only, and on Linux not the runner's to read.
  const archive = await promisify(execFile)(
    'docker',
    [
      'exec',
      `${project}-controller-1`,
      'tar',
      '-czf',
      '-',
      '-C',
      `${home}/server/controller/runs`,
      '.',
    ],
    { encoding: 'buffer', maxBuffer: 512 * 1024 * 1024 },
  ).catch((error: unknown) => {
    console.warn(`Controller runs were not saved: ${String(error)}`);
    return undefined;
  });
  if (archive) {
    await writeFile(join(logs, 'controller-runs.tar.gz'), archive.stdout);
  }
});

afterAll(async () => {
  await stack?.saveLogs();
  await stack?.dispose();
});

const anthropic = { kind: 'api-key', key_env: 'ANTHROPIC_API_KEY' };
const openai = { kind: 'api-key', key_env: 'OPENAI_API_KEY' };

// How each harness loads a Skill: its Skill tool, or for Codex reading SKILL.md.
const harnesses = [
  {
    format: 'claude',
    agent: { harness: 'claude', model: 'anthropic/claude-sonnet-5-5', auth: anthropic },
    useSkill: 'fake-mcp: Skill {"skill":"canary-phrase:canary-phrase"}',
  },
  {
    format: 'codex',
    agent: { harness: 'codex', model: 'openai/gpt-5.5', auth: openai },
    useSkill:
      'fake-run: `cat "$CODEX_HOME"/plugins/cache/malm-evaluation/canary-phrase/*/skills/canary-phrase/SKILL.md`',
  },
  {
    format: 'opencode',
    agent: { harness: 'opencode', model: 'anthropic/claude-sonnet-5-5', auth: anthropic },
    useSkill: 'fake-mcp: skill {"name":"canary-phrase"}',
  },
];

const setupSkillEval = async (stacked: Stack, harness: (typeof harnesses)[number]) => {
  const directory = await copyEval('skills-plugin');
  const { format, agent, useSkill } = harness;
  const { key_env: key } = agent.auth;
  const scenario = (id: string, prompt: string) => ({
    id,
    prompt,
    requirements: [{ id: `${id}-budget`, kind: 'call-limit', max_calls: 3 }],
  });
  const config = {
    name: `skills-plugin-${format}`,
    company: {
      id: 'malm',
      name: 'Malm',
      logo_url: 'https://example.com/logo.png',
      product: { id: 'malm', name: 'Malm' },
    },
    source: { kind: 'local', path: 'plugin' },
    interface: { kind: 'plugin', format, ...(format === 'opencode' ? { entry: 'index.ts' } : {}) },
    agents: { trials: [agent] },
    env: { [key]: { kind: 'env', from_env: key } },
    settings: { concurrency: 1, repetitions: 1 },
    scenarios: [
      scenario('uses-skill', `Give the phrase. ${useSkill}`),
      scenario('ignores-skill', 'Give the phrase. fake-run: `echo guess`'),
    ],
  };
  await writeFile(join(directory, 'eval.json'), JSON.stringify(config));
  return setupDirectory(stacked.account, directory, await usePluginFolder(directory));
};

describe('a plugin that is only a Skill', () => {
  test('server up, with both model secrets', async () => {
    stack = await startStack();
    const model = await addPlaceholderModelSecret(stack.account);
    const other = await addPlaceholderOpenAiSecret(stack.account);
    expect([stack.up.code, model.code, other.code]).toStrictEqual([0, 0, 0]);
  });

  test.for(harnesses)(
    '$format: a used Skill passes the call limit, an unused one is product not used',
    async (harness) => {
      if (!stack) {
        throw new Error('The server did not start.');
      }
      const evaluation = await setupSkillEval(stack, harness);
      const execution = await executeEval(stack.account, evaluation);
      await watchExecution(stack.account, execution);
      const results = await malm(stack.account, ['execution', 'results', execution]);
      const trials = dataOf(skillResultsSchema, results).results.execution.trials.map(
        ({ scenario_id, result, interface_calls, findings }) => ({
          scenario_id,
          result,
          interface_calls,
          notUsed: findings.some((finding) => finding.explanation.startsWith('Product not used')),
        }),
      );
      expect(new Map(trials.map((trial) => [trial.scenario_id, trial]))).toStrictEqual(
        new Map([
          [
            'uses-skill',
            {
              scenario_id: 'uses-skill',
              result: 'passed',
              interface_calls: { confirmed_calls: 1, coverage: 'complete' },
              notUsed: false,
            },
          ],
          [
            'ignores-skill',
            {
              scenario_id: 'ignores-skill',
              result: 'failed',
              interface_calls: { confirmed_calls: 0, coverage: 'complete' },
              notUsed: true,
            },
          ],
        ]),
      );
    },
  );
});
