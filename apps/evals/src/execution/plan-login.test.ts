import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  enumerateTrials,
  evalConfigSchema,
  type EvalConfig,
  type PlanAuth,
} from '@malm/eval-contracts';
import { executeAssignedEvaluation } from './assigned/execute.ts';
import { launchHarbor } from './harbor/launch-harbor.ts';
import { harborEvaluationJobSchema } from './harbor/schemas/harbor-evaluation-job.schema.ts';
import { writeJobConfig } from './harbor/write-job-config.ts';
import { readRunRecord } from '../storage/execution-storage.ts';
import { saveTrialRecord } from '../storage/trial-storage.ts';
import { candidate } from './rerun.fixture.ts';

vi.mock(import('./harbor/launch-harbor.ts'), () => ({ launchHarbor: vi.fn() }));

const fixtures = join(import.meta.dirname, '../../../../fixtures/local-eval-run');
const loginFile = (plan: PlanAuth) =>
  plan === 'claude-plan'
    ? '/controller/executions/plan-login/claude-token'
    : '/controller/executions/plan-login/chatgpt-auth.json';
const docker = {
  provider: 'docker' as const,
  sandbox_timeout_sec: 900,
  labels: { 'malm.io/execution': '00000000-0000-4000-8000-000000000001' },
};
const profile = {
  protocol: 'split_v1' as const,
  effective_concurrency: 1,
  process: { cpu_millis: 500, memory_mib: 768, pids: 192 },
  main: { cpu_millis: 500, memory_mib: 1024, pids: 64 },
};

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'malm-plan-login-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const claudeConfig = async (): Promise<EvalConfig> =>
  evalConfigSchema.parse({
    evaluation_id: 'local-server-claude-pass',
    ...JSON.parse(await readFile(join(fixtures, 'claude-pass/eval.json'), 'utf8')),
  });

const codexConfig = async (): Promise<EvalConfig> => {
  const claude = await claudeConfig();
  return evalConfigSchema.parse({
    ...claude,
    agents: [
      { kind: 'codex', model: 'gpt-5.5', auth: { kind: 'api-key', key_env: 'OPENAI_API_KEY' } },
    ],
    env: { OPENAI_API_KEY: { kind: 'env', from_env: 'OPENAI_API_KEY' } },
    settings: { repetitions: 1, concurrency: 1 },
  });
};

const write = async (config: EvalConfig, plan: PlanAuth) => {
  const directory = join(root, plan);
  const task = join(directory, 'task');
  await mkdir(join(directory, 'evidence'), { recursive: true });
  await mkdir(task, { recursive: true });
  await writeJobConfig({
    directory,
    workspaceDirectory: directory,
    attempts: enumerateTrials('plan-login-eval', config),
    evidenceDirectory: join(directory, 'evidence'),
    executionId: '00000000-0000-4000-8000-000000000001',
    config,
    candidate,
    taskDirectories: [task],
    taskEnforcement: profile,
    provider: docker,
    planLogin: { plan, file: loginFile(plan) },
  });
  return harborEvaluationJobSchema.parse(
    JSON.parse(await readFile(join(directory, 'harbor-job.json'), 'utf8')),
  );
};

test('a local Docker Claude plan trial uploads its login and carries no API key', async () => {
  const job = await write(await claudeConfig(), 'claude-plan');
  expect(job.environment).toMatchObject({ type: 'docker' });
  expect(job.agents[0]?.env).toStrictEqual({});
  expect(job.agents[0]?.kwargs['mounted_oauth_token_path']).toStrictEqual(
    '/run/malm-plan/claude/oauth-token',
  );
  expect(job.agents[0]?.kwargs['plan_login_file']).toStrictEqual(loginFile('claude-plan'));
  expect(job.agents[0]?.kwargs['direct_credential']).toStrictEqual(undefined);
});

test('a local Docker ChatGPT plan trial uploads its login and carries no API key', async () => {
  const job = await write(await codexConfig(), 'chatgpt-plan');
  expect(job.environment).toMatchObject({ type: 'docker' });
  expect(job.agents[0]?.env).toStrictEqual({});
  expect(job.agents[0]?.kwargs['mounted_auth_json_path']).toStrictEqual(
    '/run/malm-plan/chatgpt/auth.json',
  );
  expect(job.agents[0]?.kwargs['plan_login_file']).toStrictEqual(loginFile('chatgpt-plan'));
  expect(job.agents[0]?.kwargs['direct_credential']).toStrictEqual(undefined);
});

test.each([
  { plan: 'claude-plan' as const, config: claudeConfig },
  { plan: 'chatgpt-plan' as const, config: codexConfig },
])('a $plan assignment records its plan as the run auth method', async ({ plan, config }) => {
  const selected = await config();
  const attempts = enumerateTrials('00000000-0000-4000-8000-000000000001', selected);
  const directory = join(root, 'run');
  const launch = vi.mocked(launchHarbor);
  launch.mockClear();
  launch.mockImplementation(async ({ workspaceDirectory }) => {
    await Promise.all(
      attempts.map((attempt) =>
        saveTrialRecord(workspaceDirectory, { ...attempt, status: 'failed' }),
      ),
    );
    return 'completed';
  });
  await executeAssignedEvaluation({
    execution_id: '00000000-0000-4000-8000-000000000001',
    directory,
    input_directory: root,
    config: selected,
    candidate,
    attempts,
    environment: {},
    task_enforcement: profile,
    provider: {
      ...docker,
      labels: {
        'malm.io/intent': 'intent-1',
        'malm.io/execution': '00000000-0000-4000-8000-000000000001',
      },
    },
    plan_login: { plan, file: loginFile(plan) },
  });
  expect((await readRunRecord(directory)).auth_method).toBe(plan);
});
