import { beforeEach, expect, test, vi } from 'vitest';
import {
  controllerPreparationRequest,
  controllerPreparationResources,
  preparedEvalCandidateSchema,
} from '@malm/eval-contracts';
import type * as Diagnostics from '../diagnostics.ts';
import type * as ChildPod from '../runtime/child-pod.ts';
import { host } from './main-host.fixture.ts';
import {
  config,
  evalConfig,
  inputSha256,
  pool,
  resetHost,
  scope,
  store,
  unit,
  work,
} from './main.fixture.ts';
import { runControllerPreparation } from './main.ts';

vi.mock('node:fs/promises', async () => {
  const { host } = await import('./main-host.fixture.ts');
  return { mkdir: host.mkdir, lstat: host.lstat };
});
vi.mock('../actions/ownership.ts', async () =>
  (await import('./main-host.fixture.ts')).ownershipDouble(),
);
vi.mock('../actions/preparation.ts', async () =>
  (await import('./main-host.fixture.ts')).preparationDouble(),
);
vi.mock('../actions/preparation-reuse.ts', async () =>
  (await import('./main-host.fixture.ts')).reuseDouble(),
);
vi.mock('../release.ts', async () => ({
  pinnedControllerRuntime: (await import('./main-host.fixture.ts')).host.pinnedRuntime,
}));
vi.mock('../runtime/child.ts', async () =>
  (await import('./main-host.fixture.ts')).registryDouble(),
);
vi.mock('./builder.ts', async () => (await import('./main-host.fixture.ts')).builderDouble());
vi.mock('../runtime/child-pod.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof ChildPod>()),
  recoverPreparationPod: (await import('./main-host.fixture.ts')).host.recoverPod,
}));
vi.mock('../diagnostics.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof Diagnostics>()),
  reportControllerError: (await import('./main-host.fixture.ts')).host.reportError,
}));
vi.mock('../control.ts', async () => ({
  controllerKubectl: (await import('./main-host.fixture.ts')).host.kubectl,
}));
vi.mock('../state.ts', async () => (await import('./main-host.fixture.ts')).stateDouble());
vi.mock('../credentials.ts', async () => ({
  controllerTargetCredentials: (await import('./main-host.fixture.ts')).host.credentials,
}));
vi.mock('./inputs.ts', async () => (await import('./main-host.fixture.ts')).inputsDouble());

/** A Compose controller: it has the Docker socket and no builder pod. */
const localConfig = { ...config, CONTROLLER_COMPUTE_IMAGE: undefined };
const directory = '/var/lib/malm-controller/preparations/' + unit.slice('malm-preparation-'.length);

const candidate = preparedEvalCandidateSchema.parse({
  kind: 'cli',
  identity: { name: 'semver' },
  inspection: { kind: 'cli', command: 'semver' },
  command: 'semver',
  args: [],
  install: {
    script: 'npm install --global semver@7.8.6',
    sha256: 'e'.repeat(64),
    checked: true,
    commands: ['semver'],
    uploads: [],
  },
  runtime: {
    kind: 'docker',
    image: 'malm-eval-runtime:local',
    image_id: `sha256:${'c'.repeat(64)}`,
    platform: 'linux/arm64',
    agent_installations: ['claude'],
    working_directory: '/workspace',
  },
});

const request = () =>
  controllerPreparationRequest(scope, evalConfig, inputSha256, controllerPreparationResources);

const prepare = () =>
  runControllerPreparation({
    config: localConfig,
    pool,
    store,
    action: work().controller_action,
    signal: new AbortController().signal,
  });

beforeEach(resetHost);

test('a Compose controller prepares locally and commits the candidate alone', async () => {
  host.credentials.mockResolvedValue({ environment: {}, policy: [] });
  host.runChild.mockResolvedValue({ code: 0, stdout: JSON.stringify(candidate), stderr: '' });

  await prepare();

  expect(host.requestPreparation).not.toHaveBeenCalled();
  expect(host.runChild).toHaveBeenCalledTimes(1);
  expect(host.runChild.mock.calls[0]?.slice(1)).toStrictEqual([
    {
      unit,
      directory,
      entry: 'controller-prepare.js',
      local: true,
      invocation: { operation: 'prepare', request: request() },
    },
    expect.any(AbortSignal),
  ]);
  expect(host.commitLocal).toHaveBeenCalledTimes(1);
  expect(host.commitLocal.mock.calls[0]?.slice(1)).toStrictEqual([scope, candidate]);
  expect(host.fail).not.toHaveBeenCalled();
});

test('setup secrets reach a local preparation and no pod request is recorded', async () => {
  host.credentials.mockResolvedValue({ environment: { TARGET_TOKEN: 'value' }, policy: [] });
  host.runChild.mockResolvedValue({ code: 0, stdout: JSON.stringify(candidate), stderr: '' });

  await prepare();

  expect(host.runChild.mock.calls[0]?.[1]).toMatchObject({
    invocation: { request: { environment: { TARGET_TOKEN: 'value' } } },
  });
});

test('a local preparation keeps setup secrets out of the durable intent', async () => {
  host.credentials.mockResolvedValue({ environment: { TARGET_TOKEN: 'value' }, policy: [] });
  host.runChild.mockResolvedValue({ code: 0, stdout: JSON.stringify(candidate), stderr: '' });

  await prepare();

  const intent = host.saveFact.mock.calls.find(([path]) => String(path).endsWith('intent.json'));
  expect(intent?.[1]).not.toHaveProperty('request.environment');
  const child = host.runChild.mock.calls[0]?.[1];
  expect(child).toMatchObject({
    invocation: { request: { environment: { TARGET_TOKEN: 'value' } } },
  });
});

test('a child that throws closes with the error message, not an unknown execution', async () => {
  host.credentials.mockResolvedValue({ environment: {}, policy: [] });
  host.runChild.mockRejectedValue(new Error('prepare entry could not start'));

  await prepare();

  expect(host.commitLocal).not.toHaveBeenCalled();
  expect(host.uncertain).not.toHaveBeenCalled();
  expect(host.fail).toHaveBeenCalledTimes(1);
  expect(host.fail.mock.calls[0]?.[2]).toStrictEqual({
    cause: {
      code: 'PREPARATION_FAILED',
      message: 'prepare entry could not start',
      next: 'Fix what the message names, then retry the execution; if it repeats, read the controller diagnostics for this execution.',
    },
  });
});

test('a refused local preparation closes with its stable cause and asks for a retry', async () => {
  host.runChild.mockResolvedValue({
    code: 1,
    stdout: '',
    stderr: `${JSON.stringify({
      error: 'PREPARATION_INTERFACE_UNSUPPORTED',
      message: 'This server cannot prepare that interface.',
    })}\n`,
  });

  await prepare();

  expect(host.commitLocal).not.toHaveBeenCalled();
  expect(host.requestPreparation).not.toHaveBeenCalled();
  expect(host.fail).toHaveBeenCalledTimes(1);
  expect(host.fail.mock.calls[0]?.[2]).toStrictEqual({
    cause: {
      code: 'PREPARATION_INTERFACE_UNSUPPORTED',
      message: 'This server cannot prepare that interface.',
      next: 'Switch the eval to a CLI interface (published package or uploaded Linux executable), a stdio MCP server from a published package, a plugin from an npm package, or a remote HTTP MCP server, then run eval setup again.',
    },
  });
});

test('a local preparation with no candidate line fails instead of committing', async () => {
  host.runChild.mockResolvedValue({ code: 0, stdout: '', stderr: '' });

  await prepare();

  expect(host.commitLocal).not.toHaveBeenCalled();
  expect(host.fail).toHaveBeenCalledTimes(1);
  expect(host.fail.mock.calls[0]?.[2]).toMatchObject({
    cause: { code: 'PREPARATION_FAILED' },
  });
});
