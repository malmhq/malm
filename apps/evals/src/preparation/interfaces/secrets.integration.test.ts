import type * as Images from '../runtime/build-image.ts';
import type * as Mcp from './mcp.ts';
import { afterEach, expect, test, vi } from 'vitest';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { evalConfigSchema, preparedEvalCandidateSchema } from '@malm/eval-contracts';
import { config, candidate } from '../../execution/rerun.fixture.ts';

const observed = vi.hoisted(() => ({
  inspect: vi.fn(),
  run: vi.fn(),
  save: vi.fn(),
  directory: '',
}));
vi.mock('../docker/runner.ts', () => ({ executePreparationDocker: observed.run }));
vi.mock('../docker/context.ts', () => ({
  withPreparationDocker: <T>(_options: unknown, work: () => Promise<T>) => work(),
  currentPreparationDocker: () => undefined,
}));
vi.mock('../../storage/preparations.ts', () => ({
  createPreparationDirectory: () => Promise.resolve(observed.directory),
  savePreparedEvalCandidate: observed.save,
}));
vi.mock('../runtime/build-image.ts', async (original) => ({
  ...(await original<typeof Images>()),
  ensureRuntimeImage: () => Promise.resolve(candidate.runtime),
}));
vi.mock('./mcp.ts', async (original) => ({
  ...(await original<typeof Mcp>()),
  inspectHttpMcp: observed.inspect,
}));
const { prepareEvaluation } = await import('../prepare.ts');

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
});

test('authenticated HTTP MCP preparation defers discovery and reads no customer credential', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-secret-prepare-'));
  observed.directory = join(directory, 'prepared');
  await mkdir(observed.directory);
  try {
    const selected = evalConfigSchema.parse({
      ...config,
      env: {
        ...config.env,
        TARGET_KEY: { secret: 'customer' },
      },
      interface: {
        kind: 'mcp-http',
        server_name: 'inventory',
        url: 'https://example.invalid/mcp',
        auth: { header: 'Authorization', key_env: 'TARGET_KEY', prefix: 'Bearer ' },
      },
    });
    const prepared = await prepareEvaluation(directory, selected, { environment: {} });
    expect(prepared).toStrictEqual({
      ...candidate,
      auth: { header: 'Authorization', key_env: 'TARGET_KEY', prefix: 'Bearer ' },
      inspection: {
        kind: 'mcp',
        tools: [],
        discovery: 'deferred',
        discovery_reason: 'pod-credential-boundary',
      },
    });
    expect(observed.inspect).not.toHaveBeenCalled();
    expect(observed.run).not.toHaveBeenCalled();
    expect(observed.save).toHaveBeenCalledWith(selected.evaluation_id, prepared, undefined);
    expect(preparedEvalCandidateSchema.safeParse(prepared).success).toBe(true);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('an npm stdio server installs at trial start without embedding a secret value', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-secret-npm-'));
  observed.directory = join(directory, 'prepared');
  await mkdir(observed.directory);
  try {
    const selected = evalConfigSchema.parse({
      ...config,
      source: { kind: 'npm', package: 'example-mcp', version: '1.0.0' },
      env: {
        ...config.env,
        TARGET_KEY: { secret: 'customer' },
      },
      interface: {
        kind: 'mcp-stdio',
        server_name: 'example',
        command: 'example-mcp',
      },
    });
    observed.run.mockResolvedValue({ stdout: '', stderr: '' });
    const prepared = await prepareEvaluation(directory, selected, {
      environment: { TARGET_KEY: 'synthetic-customer-value' },
    });
    const installed = preparedEvalCandidateSchema.parse(prepared);
    expect.assert(installed.install); // The exact published version is installed in every trial.
    expect(installed.install.script).toContain('example-mcp@1.0.0');
    expect(installed.install.commands).toStrictEqual([]);
    // Trial secrets reach setup through the environment, never through the script.
    expect(installed.install.script).not.toContain('synthetic-customer-value');
    expect(installed.inspection).toStrictEqual({
      kind: 'mcp',
      tools: [],
      discovery: 'deferred',
      discovery_reason: 'install-at-start',
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
