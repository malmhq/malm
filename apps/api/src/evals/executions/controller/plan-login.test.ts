import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ControllerOperationError } from './diagnostics.ts';
import { cliPlanLoginPath, deliveredPlanLogin, stagePlanLogin } from './plan-login.ts';

const executionId = '00000000-0000-4000-8000-000000000001';
const token = `sk-ant-oat01-${'a'.repeat(80)}-plan-token-sentinel`;

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'malm-plan-login-controller-'));
  vi.stubEnv('MALM_HOME', home);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

const writeLogin = async (content: string) => {
  const path = cliPlanLoginPath('claude-plan', executionId);
  await mkdir(join(home, 'server', 'plan-secrets'), { recursive: true, mode: 0o700 });
  await writeFile(path, content, { mode: 0o600 });
  return path;
};

const code = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error instanceof ControllerOperationError ? error.code : 'not-a-controller-error';
  }
  return undefined;
};

test("the controller stages this execution's plan login as a private copy", async () => {
  await writeLogin(token);
  const directory = join(home, 'server', 'controller', 'run-1');
  const staged = await stagePlanLogin({ plan: 'claude-plan', executionId, directory });
  expect(staged).toStrictEqual(join(directory, 'claude-token'));
  expect(await readFile(staged, 'utf8')).toStrictEqual(token);
  expect((await stat(staged)).mode & 0o777).toStrictEqual(0o600);
});

test('a login the CLI never wrote fails the attempt before any sandbox starts', async () => {
  expect(
    await code(() =>
      stagePlanLogin({
        plan: 'chatgpt-plan',
        executionId,
        directory: join(home, 'server', 'controller', 'run-2'),
      }),
    ),
  ).toStrictEqual('TRIAL_PLAN_SECRET_MISSING');
});

test('a symlinked login is not followed', async () => {
  const real = join(home, 'elsewhere');
  await writeFile(real, token, { mode: 0o600 });
  const path = cliPlanLoginPath('claude-plan', executionId);
  await mkdir(join(home, 'server', 'plan-secrets'), { recursive: true, mode: 0o700 });
  await symlink(real, path);
  expect(
    await code(() =>
      stagePlanLogin({
        plan: 'claude-plan',
        executionId,
        directory: join(home, 'server', 'controller', 'run-3'),
      }),
    ),
  ).toStrictEqual('TRIAL_PLAN_SECRET_MISSING');
});

test('an empty login fails as invalid rather than reaching the trial', async () => {
  await writeLogin('');
  expect(
    await code(() =>
      stagePlanLogin({
        plan: 'claude-plan',
        executionId,
        directory: join(home, 'server', 'controller', 'run-4'),
      }),
    ),
  ).toStrictEqual('TRIAL_PLAN_SECRET_INVALID');
});

test('a plan login is delivered whichever sandbox runs the trial', async () => {
  await writeLogin(token);
  const directory = join(home, 'server', 'controller', 'run-3');
  expect(await deliveredPlanLogin({ plan: 'claude-plan', executionId, directory })).toStrictEqual({
    plan: 'claude-plan',
    file: join(directory, 'claude-token'),
  });
});
