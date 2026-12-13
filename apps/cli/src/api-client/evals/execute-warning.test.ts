import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { isJsonObject, parseJson, sandboxSettingsSchema } from '@malm/contracts';
import type * as Account from '../account.ts';
import type * as Definition from './setup/definition.ts';
import type * as Client from '../client.ts';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const boundary = vi.hoisted(() => ({
  account: vi.fn(),
  definition: vi.fn(),
  request: vi.fn(),
  run: vi.fn(),
}));

vi.mock('../account.ts', async (original) => ({
  ...(await original<typeof Account>()),
  loadAccount: boundary.account,
}));
vi.mock('./setup/definition.ts', async (original) => ({
  ...(await original<typeof Definition>()),
  readDefinition: boundary.definition,
  scopeFor: () => ({ origin: 'https://fixture.invalid', profile: 'local', organization_id: org }),
}));
vi.mock('../client.ts', async (original) => ({
  ...(await original<typeof Client>()),
  requestApiJson: boundary.request,
}));
vi.mock('../../server/process.ts', () => ({ runProcess: boundary.run }));

import { registerEvaluationExecute } from './execute-command.ts';
import { writeServerState } from '../../server/state.ts';

const evaluation = '00000000-0000-4000-8000-000000000001';
const org = '00000000-0000-4000-8000-000000000003';

const settings = (provider: string) =>
  sandboxSettingsSchema.parse({
    selection: { provider, secret: provider === 'e2b' ? 'e2b' : null },
    providers: [
      { provider: 'docker', verified: true },
      { provider: 'e2b', verified: false },
    ],
  });

const preview = {
  blockers: [],
  warnings: [],
  credentials: [],
  trials: [],
  resources: { cpu_millis: 1, memory_mib: 1, disk_mib: 1, pids: 1, timeout_seconds: 0 },
  preparation_timeout_seconds: 0,
};

let home: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'malm-execute-warning-'));
  vi.stubEnv('MALM_HOME', home);
  vi.clearAllMocks();
  await writeServerState({
    schema_version: 2,
    runtime: 'k3d',
    cluster: 'malm',
    registry: 'malm-registry',
    registry_created: false,
    status: 'ready',
    port: 3100,
    origin: 'http://127.0.0.1:3100',
    profile: 'local',
  });
  boundary.account.mockResolvedValue({
    origin: 'https://fixture.invalid',
    key: 'org-key',
    profile: 'local',
    identity: { organization: { id: org } },
  });
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

/** `malm eval execute --dry-run` on the given sandbox; the run itself is not started. */
const dryRun = async (provider: string): Promise<{ stderr: string; next: string }> => {
  boundary.run.mockResolvedValue({ code: 0, stdout: '', stderr: '' });
  boundary.definition.mockResolvedValue({ config: { agents: [{ kind: 'claude' }] } });
  boundary.request.mockResolvedValueOnce(settings(provider)).mockResolvedValueOnce(preview);
  const output: string[] = [];
  const writes = vi
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk: string | Uint8Array) => {
      output.push(String(chunk));
      return true;
    });
  const stderr: string[] = [];
  const errors = vi
    .spyOn(process.stderr, 'write')
    .mockImplementation((chunk: string | Uint8Array) => {
      stderr.push(String(chunk));
      return true;
    });
  const program = new Command().exitOverride();
  registerEvaluationExecute(program, {
    account: () => ({ profile: 'local', allowLoopbackHttp: false }),
    mode: () => 'json',
    packageRoot: home,
    sweepAfter: () => Promise.resolve(),
  });
  try {
    await program.parseAsync(['execute', '--evaluation', evaluation, '--dry-run'], {
      from: 'user',
    });
  } finally {
    writes.mockRestore();
    errors.mockRestore();
  }
  const value = parseJson(output.join(''));
  const next = isJsonObject(value) ? value['next'] : undefined;
  return { stderr: stderr.join(''), next: typeof next === 'string' ? next : '' };
};

const dockerWarning =
  'Warning: Local Docker runs trials in Docker on this machine, and the trial can read the model key';

test('a run on local Docker warns before the run and in the JSON next step', async () => {
  const outcome = await dryRun('docker');
  expect(outcome.stderr).toContain(dockerWarning);
  expect(outcome.next).toContain(dockerWarning);
});

test('a run on a provider does not show the local Docker warning', async () => {
  const outcome = await dryRun('e2b');
  expect(outcome.stderr).not.toContain('Local Docker');
  expect(outcome.next).not.toContain('Local Docker');
});
