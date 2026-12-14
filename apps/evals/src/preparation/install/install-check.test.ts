import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { evalConfigSchema, type EvalConfig, type PreparedEvalRuntime } from '@malm/eval-contracts';
import { buildInstallPlan } from './install-plan.ts';
import { checkInstallPlan, INSTALL_CHECK_FAILED } from './install-check.ts';

type Run = (
  args: string[],
  options: { env?: NodeJS.ProcessEnv },
) => Promise<{ stdout: string; stderr: string }>;
type Context = { preparation: { owner: { org_id: string } } };

const host = vi.hoisted(() => {
  const state: { run: ReturnType<typeof vi.fn<Run>>; context: Context | undefined } = {
    run: vi.fn<Run>(),
    context: undefined,
  };
  return state;
});

vi.mock('../docker/runner.ts', () => ({ executePreparationDocker: host.run }));
vi.mock('../docker/context.ts', () => ({
  currentPreparationDocker: () => host.context,
}));

const base = {
  evaluation_id: 'install-check',
  name: 'Install check fixture',
  company: {
    id: 'malm',
    name: 'Malm',
    logo_url: 'https://example.com/logo.png',
    product: { id: 'malm', name: 'Malm' },
  },
  env: {
    OPENAI_API_KEY: { kind: 'env' as const, from_env: 'OPENAI_API_KEY' },
    TOOL_TOKEN: { kind: 'env' as const, from_env: 'HOST_TOKEN' },
  },
  agents: [
    {
      kind: 'codex' as const,
      model: 'gpt-5',
      auth: { kind: 'api-key' as const, key_env: 'OPENAI_API_KEY' },
    },
  ],
  settings: { concurrency: 1, repetitions: 1 },
  scenarios: [
    {
      id: 'scenario',
      prompt: 'Do the task.',
      requirements: [
        {
          id: 'output',
          kind: 'file' as const,
          path: '/workspace/result',
          expect: { exists: true },
        },
      ],
    },
  ],
};

const cliConfig: EvalConfig = evalConfigSchema.parse({
  ...base,
  source: { kind: 'download', url: 'https://example.com/tool', sha256: 'd'.repeat(64) },
  interface: { kind: 'cli', command: 'tool', readiness_args: ['--version'] },
});

const gitConfig: EvalConfig = evalConfigSchema.parse({
  ...base,
  source: {
    kind: 'git-repository',
    url: 'https://example.com/tool.git',
    revision: 'a'.repeat(40),
    include: ['package.json'],
    build: { kind: 'node', package_manager: 'npm' },
  },
  interface: { kind: 'cli', command: 'tool' },
});

const runtime: PreparedEvalRuntime = {
  kind: 'docker',
  image: 'malm-eval-runtime:pinned',
  image_id: `sha256:${'a'.repeat(64)}`,
  platform: 'linux/arm64',
  working_directory: '/workspace',
  agent_installations: ['codex@1.0.0'],
};

let directory: string;
let executable: string;
let project: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'malm-install-check-'));
  executable = join(directory, 'candidate.bin');
  await writeFile(executable, 'binary');
  project = join(directory, 'project');
  await mkdir(project);
  await writeFile(join(project, 'package.json'), '{"name":"tool"}');
  host.run.mockReset();
  host.context = undefined;
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const plan = () =>
  buildInstallPlan({
    config: cliConfig,
    executable: { path: executable, sha256: 'd'.repeat(64), command: 'tool' },
  });

const gitPlan = () =>
  buildInstallPlan({
    config: gitConfig,
    project: { path: project },
  });

const calls = () => host.run.mock.calls.map(([args]) => args);

test('the check installs as root, then probes readiness as the trial user offline', async () => {
  host.run.mockImplementation((args) => {
    if (args[0] === 'exec' && args.includes('--user') && args.includes('1000')) {
      return Promise.resolve({ stdout: '1.2.3\n', stderr: '' });
    }
    if (args[0] === 'exec') {
      return Promise.resolve({ stdout: 'installed\n', stderr: '' });
    }
    if (args[0] === 'inspect') {
      return Promise.resolve({ stdout: 'bridge \n', stderr: '' });
    }
    return Promise.resolve({ stdout: '', stderr: '' });
  });
  const result = await checkInstallPlan({
    config: cliConfig,
    runtime,
    plan: plan(),
    directory,
    environment: { HOST_TOKEN: 'synthetic-value' },
  });
  expect(result).toStrictEqual({ checked: true });
  const [create, , install, networkInspect, disconnect, ready] = calls();
  expect.assert(create && install && networkInspect && disconnect && ready);
  expect(create.slice(0, 2)).toStrictEqual(['create', '--name']);
  expect(create).toContain(runtime.image_id);
  expect(create[create.indexOf('--user') + 1]).toBe('0');
  // The check models the bounded trial profile, not a privileged container.
  expect(create).toContain('--cap-drop');
  expect(create).toContain('no-new-privileges:true');
  // The staging directory is the one mount; the script and uploads live in it.
  expect(create.join(' ')).toContain(`${join(directory, 'install')}:/opt/malm/install`);
  // The install runs as root with the trial secrets resolved through from_env.
  expect(install.slice(0, 4)).toStrictEqual(['exec', '--user', '0', '--env']);
  expect(install).toContain('TOOL_TOKEN');
  expect(install).not.toContain('OPENAI_API_KEY');
  expect(host.run.mock.calls[2]?.[1].env?.['TOOL_TOKEN']).toBe('synthetic-value');
  // The uploaded executable is copied where the install plan expects it.
  expect(await readFile(join(directory, 'install/upload/candidate.bin'), 'utf8')).toBe('binary');
  expect(install.slice(-2)).toStrictEqual(['sh', '/opt/malm/install/install.sh']);
  // The readiness probe is argv, as the trial user, after the network is gone.
  expect(networkInspect.slice(0, 2)).toStrictEqual(['inspect', '--format']);
  expect(disconnect.slice(0, 2)).toStrictEqual(['network', 'disconnect']);
  expect(ready).toStrictEqual(['exec', '--user', '1000', create[2], 'tool', '--version']);
  const log = await readFile(join(directory, 'install-check.log'), 'utf8');
  expect(log).toBe('installed\n1.2.3\n');
});

test('a source build runs against a writable copy of its uploaded folder', async () => {
  host.run.mockResolvedValue({ stdout: '', stderr: '' });
  await checkInstallPlan({
    config: gitConfig,
    runtime,
    plan: gitPlan(),
    directory,
    environment: { HOST_TOKEN: 'synthetic-value' },
  });
  const [create] = calls();
  expect.assert(create);
  // The project folder is copied into writable staging where the plan builds it.
  expect(await readFile(join(directory, 'install/upload/project/package.json'), 'utf8')).toBe(
    '{"name":"tool"}',
  );
  expect(create.join(' ')).toContain(`${join(directory, 'install')}:/opt/malm/install`);
  // The prepared files on the host are untouched.
  expect(await readFile(join(project, 'package.json'), 'utf8')).toBe('{"name":"tool"}');
});

test('a failed install reports its stable code and the captured log', async () => {
  host.run.mockImplementation((args) => {
    if (args[0] === 'exec' && args.includes('0')) {
      return Promise.reject(
        Object.assign(new Error('command failed'), {
          stdout: Buffer.from('npm ERR! 404 token synthetic-value\n'),
          stderr: Buffer.from('tool@1.4.2 not found\n'),
        }),
      );
    }
    return Promise.resolve({ stdout: '', stderr: '' });
  });
  const check = checkInstallPlan({
    config: cliConfig,
    runtime,
    plan: plan(),
    directory,
    environment: { HOST_TOKEN: 'synthetic-value' },
  });
  await expect(check).rejects.toMatchObject({ code: INSTALL_CHECK_FAILED });
  await expect(check).rejects.toThrow(/tool@1\.4\.2 not found/u);
  const log = await readFile(join(directory, 'install-check.log'), 'utf8');
  expect(log).toContain('npm ERR! 404');
  expect(log).toContain('tool@1.4.2 not found');
  // A selected trial secret never appears in the log the caller carries.
  expect(log).not.toContain('synthetic-value');
  // The failed check container is removed.
  expect(calls().at(-1)?.slice(0, 2)).toStrictEqual(['rm', '--force']);
});

test('a readiness probe that cannot be made offline fails the check', async () => {
  host.run.mockImplementation((args) => {
    if (args[0] === 'inspect') {
      return Promise.resolve({ stdout: 'bridge \n', stderr: '' });
    }
    if (args[0] === 'network') {
      return Promise.reject(new Error('network disconnect refused'));
    }
    return Promise.resolve({ stdout: '', stderr: '' });
  });
  await expect(
    checkInstallPlan({
      config: cliConfig,
      runtime,
      plan: plan(),
      directory,
      environment: { HOST_TOKEN: 'synthetic-value' },
    }),
  ).rejects.toMatchObject({ code: INSTALL_CHECK_FAILED });
});

test('pod-mode preparation records that the check did not run', async () => {
  host.context = { preparation: { owner: { org_id: 'org' } } };
  expect(
    await checkInstallPlan({
      config: cliConfig,
      runtime,
      plan: plan(),
      directory,
      environment: {},
    }),
  ).toStrictEqual({ checked: false });
  expect(host.run).not.toHaveBeenCalled();
});

test('an evaluation with no install script runs no sandbox', async () => {
  const remote = evalConfigSchema.parse({
    ...base,
    interface: { kind: 'mcp-http', server_name: 'remote', url: 'https://example.com/mcp' },
  });
  expect(
    await checkInstallPlan({
      config: remote,
      runtime,
      plan: buildInstallPlan({ config: remote }),
      directory,
      environment: {},
    }),
  ).toStrictEqual({ checked: false });
  expect(host.run).not.toHaveBeenCalled();
});
