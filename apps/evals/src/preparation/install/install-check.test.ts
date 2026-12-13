import { mkdtemp, readFile, rm } from 'node:fs/promises';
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

const config: EvalConfig = evalConfigSchema.parse({
  evaluation_id: 'install-check',
  name: 'Install check fixture',
  company: {
    id: 'malm',
    name: 'Malm',
    logo_url: 'https://example.com/logo.png',
    product: { id: 'malm', name: 'Malm' },
  },
  source: {
    kind: 'download',
    url: 'https://example.com/tool',
    sha256: 'd'.repeat(64),
  },
  env: {
    OPENAI_API_KEY: { kind: 'env', from_env: 'OPENAI_API_KEY' },
    TOKEN: { secret: 'customer' },
  },
  interface: { kind: 'cli', command: 'tool', readiness_args: ['--version'] },
  agents: [{ kind: 'codex', model: 'gpt-5', auth: { kind: 'api-key', key_env: 'OPENAI_API_KEY' } }],
  settings: { concurrency: 1, repetitions: 1 },
  scenarios: [
    {
      id: 'scenario',
      prompt: 'Do the task.',
      requirements: [
        { id: 'output', kind: 'file', path: '/workspace/result', expect: { exists: true } },
      ],
    },
  ],
});

const runtime: PreparedEvalRuntime = {
  kind: 'docker',
  image: 'malm-eval-runtime:pinned',
  image_id: `sha256:${'a'.repeat(64)}`,
  platform: 'linux/arm64',
  working_directory: '/workspace',
  agent_installations: ['codex@1.0.0'],
};

const plan = () =>
  buildInstallPlan({
    config,
    executable: { path: '/prepared/candidate.bin', sha256: 'd'.repeat(64), command: 'tool' },
  });

let directory: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'malm-install-check-'));
  host.run.mockReset();
  host.context = undefined;
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

test('the check runs the exact script once as root in the runtime image', async () => {
  host.run.mockResolvedValue({ stdout: 'installed\n', stderr: 'warning\n' });
  const result = await checkInstallPlan({
    config,
    runtime,
    plan: plan(),
    directory,
    environment: { TOKEN: 'synthetic-value' },
  });
  expect(result).toStrictEqual({ checked: true, log: 'installed\nwarning\n' });
  const [args, options] = host.run.mock.calls[0] ?? [[], {}];
  expect(args.slice(0, 2)).toStrictEqual(['run', '--rm']);
  expect(args[args.indexOf('--user') + 1]).toBe('0');
  expect(args).toContain(runtime.image_id);
  const upload = plan().uploads[0];
  expect.assert(upload);
  expect(args).toContain(`${upload.source}:/opt/malm/install/upload/candidate.bin:ro`);
  expect(args.at(-1)).toBe('sh /opt/malm/install/install.sh && tool --version');
  expect(options.env?.['TOKEN']).toBe('synthetic-value');
  expect(await readFile(join(directory, 'install-check.log'), 'utf8')).toBe('installed\nwarning\n');
});

test('a failed install reports its stable code and the install log', async () => {
  host.run.mockRejectedValue(
    Object.assign(new Error('command failed'), {
      stdout: 'npm ERR! 404\n',
      stderr: 'tool@1.4.2 not found\n',
    }),
  );
  const check = checkInstallPlan({ config, runtime, plan: plan(), directory, environment: {} });
  await expect(check).rejects.toMatchObject({ code: INSTALL_CHECK_FAILED });
  await expect(check).rejects.toThrow(/tool@1\.4\.2 not found/u);
  expect(await readFile(join(directory, 'install-check.log'), 'utf8')).toContain('npm ERR! 404');
});

test('pod-mode preparation records that the check did not run', async () => {
  host.context = { preparation: { owner: { org_id: 'org' } } };
  const result = await checkInstallPlan({
    config,
    runtime,
    plan: plan(),
    directory,
    environment: {},
  });
  expect(result).toStrictEqual({ checked: false, log: '' });
  expect(host.run).not.toHaveBeenCalled();
});

test('an evaluation with no install script runs no sandbox', async () => {
  const empty = buildInstallPlan({
    config: {
      evaluation_id: 'no-install',
      name: 'Remote fixture',
      company: config.company,
      interface: { kind: 'mcp-http', server_name: 'remote', url: 'https://example.com/mcp' },
      agents: config.agents,
      settings: { concurrency: 1, repetitions: 1 },
      scenarios: config.scenarios,
    } satisfies EvalConfig,
  });
  expect(
    await checkInstallPlan({ config, runtime, plan: empty, directory, environment: {} }),
  ).toStrictEqual({ checked: false, log: '' });
  expect(host.run).not.toHaveBeenCalled();
});
