import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type * as Account from '../../account.ts';
import type * as Access from '../execution/access.ts';
import {
  deleteRecordedPlanSecret,
  planLoginFilePath,
  readPlanSecretRecord,
  sweepTerminalPlanSecrets,
  writePlanLoginFile,
  writePlanSecretRecord,
} from './plan-secret.ts';
import { planLoginInSandboxWarning } from '../../sandboxes/plan-login-warning.ts';
import { writeServerState } from '../../../server/state.ts';

const host = vi.hoisted(() => ({ account: vi.fn(), read: vi.fn() }));
vi.mock('../../account.ts', async (original) => ({
  ...(await original<typeof Account>()),
  loadAccount: host.account,
}));
vi.mock('../execution/access.ts', async (original) => ({
  ...(await original<typeof Access>()),
  readExecution: host.read,
}));

const executionId = '00000000-0000-4000-8000-000000000001';
const orgId = '00000000-0000-4000-8000-000000000002';
const evaluationId = '00000000-0000-4000-8000-000000000003';
const token = `sk-ant-oat01-${'a'.repeat(80)}-plan-token-sentinel`;
const accountOptions = { profile: 'local', allowLoopbackHttp: true } as const;

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'malm-plan-login-local-'));
  vi.stubEnv('MALM_HOME', home);
  vi.clearAllMocks();
  await writeServerState({
    schema_version: 2,
    runtime: 'compose',
    status: 'ready',
    port: 3100,
    origin: 'http://127.0.0.1:3100',
    profile: 'local',
  });
  host.account.mockResolvedValue({
    origin: 'http://127.0.0.1:3100',
    key: 'org-key',
    profile: 'local',
    identity: { organization: { id: orgId } },
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { recursive: true, force: true });
});

const record = () =>
  writePlanSecretRecord({
    schema_version: 1,
    execution_id: executionId,
    evaluation_id: evaluationId,
    org_id: orgId,
    plan: 'claude-plan',
  });

test('a Compose plan login is one private file beside its metadata record', async () => {
  await writePlanLoginFile('claude-plan', executionId, token);
  const path = planLoginFilePath('claude-plan', executionId);
  expect(path).toStrictEqual(join(home, 'server', 'plan-secrets', `${executionId}.claude-token`));
  expect(await readFile(path, 'utf8')).toStrictEqual(token);
  expect((await stat(path)).mode & 0o777).toStrictEqual(0o600);
  expect(planLoginFilePath('chatgpt-plan', executionId)).toStrictEqual(
    join(home, 'server', 'plan-secrets', `${executionId}.chatgpt-auth.json`),
  );
});

test('deleting a recorded Compose plan removes its login files without kubectl', async () => {
  await record();
  await writePlanLoginFile('claude-plan', executionId, token);
  const run = vi.fn();
  expect(await deleteRecordedPlanSecret(accountOptions, executionId, { run })).toStrictEqual(true);
  expect(run).not.toHaveBeenCalled();
  expect(await readPlanSecretRecord(executionId)).toBeUndefined();
  await expect(readFile(planLoginFilePath('claude-plan', executionId), 'utf8')).rejects.toThrow();
});

test('the Compose sweep keeps a running execution login and drops a finished one', async () => {
  const running = '00000000-0000-4000-8000-000000000004';
  await record();
  await writePlanLoginFile('claude-plan', executionId, token);
  await writePlanSecretRecord({
    schema_version: 1,
    execution_id: running,
    evaluation_id: evaluationId,
    org_id: orgId,
    plan: 'chatgpt-plan',
  });
  await writePlanLoginFile('chatgpt-plan', running, '{"auth_mode":"chatgpt"}');
  host.read.mockImplementation((_account, scope: { execution: string }) =>
    Promise.resolve({
      status: scope.execution === executionId ? 'completed' : 'running',
    }),
  );
  expect(await sweepTerminalPlanSecrets(accountOptions)).toStrictEqual({ deleted: 1 });
  expect(await readPlanSecretRecord(executionId)).toBeUndefined();
  expect(await readFile(planLoginFilePath('chatgpt-plan', running), 'utf8')).toStrictEqual(
    '{"auth_mode":"chatgpt"}',
  );
});

test('the Docker plan warning names the plan login and says it reaches the trial', () => {
  expect(planLoginInSandboxWarning('e2b', 'claude-plan')).toBeNull();
  expect(planLoginInSandboxWarning('docker', undefined)).toBeNull();
  expect(planLoginInSandboxWarning('docker', 'claude-plan')).toContain('Claude plan login');
  expect(planLoginInSandboxWarning('docker', 'chatgpt-plan')).toContain('ChatGPT plan login');
  expect(planLoginInSandboxWarning('docker', 'chatgpt-plan')).toContain(
    'trial can read the ChatGPT plan login delivered to it',
  );
});
