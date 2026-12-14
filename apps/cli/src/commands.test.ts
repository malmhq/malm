import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jsonObjectSchema } from '@malm/contracts';
import { evaluationSchema, evaluationSetupConfigSchema } from '@malm/eval-contracts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type * as Account from './api-client/account.ts';
import { loadAccount, saveAccount } from './api-client/account.ts';
import type * as Definition from './api-client/evals/setup/definition.ts';
import { readDefinition } from './api-client/evals/setup/definition.ts';
import type * as ExecutionAccess from './api-client/evals/execution/access.ts';
import { createCli } from './cli.ts';
import { printError } from './presentation.ts';

vi.mock('./api-client/account.ts', async (original) => ({
  ...(await original<typeof Account>()),
  loadAccount: vi.fn(),
  saveAccount: vi.fn(),
}));
vi.mock('./api-client/evals/setup/definition.ts', async (original) => ({
  ...(await original<typeof Definition>()),
  readDefinition: vi.fn(),
}));
const boundary = vi.hoisted(() => ({ history: vi.fn(), read: vi.fn(), watch: vi.fn() }));
vi.mock('./api-client/evals/execution/access.ts', async (original) => ({
  ...(await original<typeof ExecutionAccess>()),
  executionHistory: boundary.history,
  readExecution: boundary.read,
}));
vi.mock('./api-client/evals/execution/watch.ts', () => ({ watchExecution: boundary.watch }));
const executionId = '10000000-0000-4000-8000-000000000003';
const stage = (state: 'completed', done: number) => ({ state, done, total: 2, failed: 0 });
const failedExecution = {
  id: executionId,
  evaluation_id: executionId,
  status: 'completed' as const,
  stage: 'done' as const,
  stages: {
    trials: stage('completed', 2),
    review: stage('completed', 2),
    analysis: stage('completed', 1),
  },
  verdict: 'failed' as const,
  failure: null,
  created_at: '2026-12-14T10:00:00.000Z',
  updated_at: '2026-12-14T10:05:00.000Z',
  work_request: { request_id: executionId, action_revision: 1, action: 'execute' },
};
const saved = vi.mocked(saveAccount);
const loaded = vi.mocked(loadAccount);
const definition = vi.mocked(readDefinition);

const organization = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Acme',
  status: 'active' as const,
};
const account: Awaited<ReturnType<typeof loadAccount>> = {
  origin: 'https://api.malmhq.com',
  profile: 'default',
  key: 'malm_fixture_key',
  identity: { actor: { kind: 'api-key', id: 'key_fixture' }, organization },
};

const collect = (target: string[]) => (chunk: string | Uint8Array) => {
  target.push(String(chunk));
  return true;
};

const runCli = async (argv: string[]) => {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const out = vi.spyOn(process.stdout, 'write').mockImplementation(collect(stdout));
  const err = vi.spyOn(process.stderr, 'write').mockImplementation(collect(stderr));
  try {
    const program = createCli('/unused-package-root');
    await program.parseAsync(['--json', ...argv], { from: 'user' });
  } catch (error) {
    printError(error instanceof Error ? error : new Error('non-error failure'), 'json');
  } finally {
    out.mockRestore();
    err.mockRestore();
  }
  const exitCode = process.exitCode;
  process.exitCode = undefined;
  return { stdout: stdout.join(''), stderr: stderr.join(''), exitCode };
};

const parse = (stdout: string) => jsonObjectSchema.parse(JSON.parse(stdout));
const failure = (stdout: string) => parse(stdout)['error'];

beforeEach(() => {
  vi.stubGlobal('MALM_CLI_VERSION', 'fixture');
  vi.stubEnv('MALM_HOME', join(tmpdir(), 'malm-commands-fixture-home'));
  loaded.mockResolvedValue(account);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  saved.mockReset();
  loaded.mockReset();
  definition.mockReset();
});

test('--version reports the version under a version key', async () => {
  vi.spyOn(process, 'argv', 'get').mockReturnValue(['node', 'malm', '--version', '--json']);
  const result = await runCli(['--version']);
  expect(parse(result.stdout.split('\n')[0] ?? '')).toStrictEqual({
    schema_version: '2.0.0',
    ok: true,
    data: { version: 'fixture' },
    next: 'Run malm <command> --help for a command’s options.',
  });
});

test('login --api-key-env refuses a malformed environment variable name', async () => {
  const result = await runCli(['login', '--api-key-env', '1NOT_A_NAME']);
  expect(failure(result.stdout)).toMatchObject({ code: 'INVALID_ARGUMENTS' });
  expect(result.exitCode).toBe(2);
  expect(saved).not.toHaveBeenCalled();
});

test('login --api-key-env distinguishes a missing variable from an empty one', async () => {
  vi.stubEnv('MALM_TEST_LOGIN_KEY', undefined);
  const missing = await runCli(['login', '--api-key-env', 'MALM_TEST_LOGIN_KEY']);
  vi.stubEnv('MALM_TEST_LOGIN_KEY', '   ');
  const empty = await runCli(['login', '--api-key-env', 'MALM_TEST_LOGIN_KEY']);
  expect(failure(missing.stdout)).toMatchObject({
    code: 'INVALID_ARGUMENTS',
    message: 'The MALM_TEST_LOGIN_KEY environment variable is not set.',
  });
  expect(failure(empty.stdout)).toMatchObject({
    code: 'INVALID_ARGUMENTS',
    message: 'The MALM_TEST_LOGIN_KEY environment variable is empty.',
  });
  expect([missing.exitCode, empty.exitCode]).toStrictEqual([2, 2]);
  expect(saved).not.toHaveBeenCalled();
});

test('login --api-key-env verifies the trimmed key and never prints it', async () => {
  vi.stubEnv('MALM_TEST_LOGIN_KEY', ' malm_fixture_key_value \n');
  const identity: Awaited<ReturnType<typeof saveAccount>> = {
    profile: 'team',
    origin: 'https://api.malmhq.com',
    actor: { kind: 'api-key', id: 'key_fixture' },
    organization,
  };
  saved.mockResolvedValue(identity);
  const result = await runCli([
    'login',
    '--api-key-env',
    'MALM_TEST_LOGIN_KEY',
    '--profile',
    'team',
  ]);
  expect(saved).toHaveBeenCalledWith(
    expect.objectContaining({ profile: 'team' }),
    'malm_fixture_key_value',
    'MALM_TEST_LOGIN_KEY',
  );
  expect(parse(result.stdout)).toMatchObject({
    ok: true,
    data: { actor: { kind: 'api-key', id: 'key_fixture' }, profile: 'team' },
  });
  expect(result.stdout).not.toContain('malm_fixture_key_value');
  expect(result.stderr).not.toContain('malm_fixture_key_value');
});

test('eval show reads one saved evaluation selected by --evaluation', async () => {
  const config = evaluationSetupConfigSchema.parse({
    name: 'Acme Search CLI',
    company: {
      id: 'acme',
      name: 'Acme, Inc.',
      product: { id: 'acme-search', name: 'Acme Search' },
    },
    source: { kind: 'npm', package: '@acme/search-cli', version: '1.4.2' },
    interface: { kind: 'cli', command: 'acme' },
    env: { ANTHROPIC_API_KEY: { kind: 'env', from_env: 'ANTHROPIC_API_KEY' } },
    agents: [
      {
        kind: 'claude',
        model: 'claude-sonnet-5-5',
        auth: { kind: 'api-key', key_env: 'ANTHROPIC_API_KEY' },
      },
    ],
    settings: { repetitions: 1, concurrency: 1 },
    scenarios: [
      {
        id: 'find-invoice',
        prompt: 'Find last month’s unpaid invoice.',
        requirements: [{ id: 'few-calls', kind: 'call-limit', max_calls: 6 }],
      },
    ],
  });
  const evaluation = evaluationSchema.parse({
    id: '10000000-0000-4000-8000-000000000002',
    org_id: organization.id,
    name: config.name,
    config: { ...config, evaluation_id: '10000000-0000-4000-8000-000000000002' },
    revision: 4,
    created_by: { kind: 'api-key', id: 'key_fixture' },
    created_at: '2026-12-03T00:00:00.000Z',
    updated_at: '2026-12-03T00:00:00.000Z',
  });
  definition.mockResolvedValue(evaluation);
  const result = await runCli(['eval', 'show', '--evaluation', evaluation.id]);
  expect(definition).toHaveBeenCalledWith(
    expect.objectContaining({ origin: account.origin }),
    evaluation.id,
  );
  expect(parse(result.stdout)).toMatchObject({
    ok: true,
    data: { id: evaluation.id, name: 'Acme Search CLI', revision: 4 },
  });
});

test('eval show refuses a malformed evaluation id before a request', async () => {
  const result = await runCli(['eval', 'show', '--evaluation', 'not-a-uuid']);
  expect(failure(result.stdout)).toMatchObject({ code: 'INVALID_ARGUMENTS' });
  expect(definition).not.toHaveBeenCalled();
});

test('execution list takes no evaluation, show takes one positional id, and the old commands are gone', async () => {
  boundary.history.mockResolvedValue({ items: [], next_cursor: null, limit: 25 });
  loaded.mockResolvedValue(account);
  const list = await runCli(['execution', 'list']);
  expect(boundary.history).toHaveBeenCalledWith(expect.anything(), {});
  expect(parse(list.stdout)).toMatchObject({ ok: true });
  const malformed = await runCli(['execution', 'show', 'not-a-uuid']);
  expect(failure(malformed.stdout)).toMatchObject({ code: 'EXECUTION_OPTIONS_INVALID' });
  const orphan = await runCli(['execution', 'show', executionId, '--interval', '5']);
  expect(failure(orphan.stdout)).toMatchObject({ code: 'EXECUTION_OPTIONS_INVALID' });
  for (const argv of [
    ['execution', 'watch', executionId],
    ['execution', 'show', executionId, '--once'],
    ['execution', 'trials', '--evaluation', executionId, '--execution', executionId],
  ]) {
    expect(failure((await runCli(argv)).stdout)).toBeDefined();
  }
});

test('execution show prints the status object once and exits 0 whatever the verdict', async () => {
  boundary.read.mockResolvedValue(failedExecution);
  const result = await runCli(['execution', 'show', executionId]);
  expect(result.exitCode).toBeUndefined();
  expect(parse(result.stdout)).toStrictEqual({
    schema_version: '2.0.0',
    ok: true,
    data: {
      id: executionId,
      evaluation_id: executionId,
      status: 'completed',
      stage: 'done',
      stages: failedExecution.stages,
      verdict: 'failed',
      failure: null,
      created_at: failedExecution.created_at,
      updated_at: failedExecution.updated_at,
    },
    next: `Run malm execution results ${executionId} to read its results.`,
  });
});

test('execution show --watch prints one JSON line per change, then the result envelope last', async () => {
  boundary.watch.mockImplementation(
    (_account: unknown, _query: unknown, observer?: { onUpdate?: (value: unknown) => void }) => {
      const trials = (done: number) => ({
        ...failedExecution,
        status: 'running' as const,
        stage: 'trials' as const,
        stages: { ...failedExecution.stages, trials: { ...failedExecution.stages.trials, done } },
      });
      for (const done of [1, 1, 2]) {
        observer?.onUpdate?.(trials(done));
      }
      return {
        data: {
          execution: { id: executionId, status: 'completed' },
          observation: {
            reason: 'terminal',
            grading: 'failed',
            resource_release: 'acknowledged',
            message: 'Observation ended.',
            next_action: { argv: ['malm', 'execution', 'results', executionId], cwd: '/' },
          },
        },
        exitCode: 2,
      };
    },
  );
  const result = await runCli(['execution', 'show', executionId, '--watch']);
  const lines = result.stdout.trim().split('\n').map(parse);
  expect(lines).toHaveLength(3);
  expect(lines[0]).toMatchObject({ event: 'progress', status: 'running', stage: 'trials' });
  expect(lines[1]).toMatchObject({ stages: { trials: { done: 2 } } });
  expect(lines[2]).toMatchObject({ ok: true, next: `malm execution results ${executionId}` });
  expect(result.exitCode).toBe(2);
});
