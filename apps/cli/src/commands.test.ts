import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { jsonObjectSchema } from '@malm/contracts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type * as Account from './api-client/account.ts';
import { loadAccount, saveAccount } from './api-client/account.ts';
import type * as Definition from './api-client/evals/setup/definition.ts';
import { readDefinition } from './api-client/evals/setup/definition.ts';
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

test('eval show refuses a malformed evaluation id before a request', async () => {
  const result = await runCli(['eval', 'show', '--evaluation', 'not-a-uuid']);
  expect(failure(result.stdout)).toMatchObject({ code: 'INVALID_ARGUMENTS' });
  expect(definition).not.toHaveBeenCalled();
});

test('execution list and show refuse malformed ids before a request', async () => {
  const list = await runCli(['execution', 'list', '--evaluation', 'not-a-uuid']);
  const show = await runCli([
    'execution',
    'show',
    '--evaluation',
    '10000000-0000-4000-8000-000000000002',
    '--execution',
    'not-a-uuid',
  ]);
  for (const result of [list, show]) {
    expect(failure(result.stdout)).toMatchObject({ code: 'EXECUTION_OPTIONS_INVALID' });
  }
  expect(loaded).not.toHaveBeenCalled();
});
