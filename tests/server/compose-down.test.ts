import { describe, expect, test } from 'vitest';
import { pathExists } from '../../apps/cli/src/files.ts';
import { serverDown } from '../../apps/cli/src/server/compose/down.ts';
import { composeReset } from '../../apps/cli/src/server/compose/reset.ts';
import {
  composeDirectory,
  composeEnvFile,
  composeFile,
} from '../../apps/cli/src/server/compose/project.ts';
import { serverUp } from '../../apps/cli/src/server/compose/up.ts';
import { serverStatePath } from '../../apps/cli/src/server/state.ts';
import {
  adminLine,
  dockerInfo,
  home,
  packageRoot,
  releaseDigests,
  runner,
  useComposeEnvironment,
} from './compose.fixture.ts';

useComposeEnvironment();

const respond =
  () =>
  (argv: string[]): { code?: number; stdout?: string; stderr?: string } =>
    dockerInfo(argv) ?? (argv.join(' ').includes('create-admin') ? { stdout: adminLine } : {});

const installed = () =>
  serverUp(
    {},
    {
      run: runner(respond()).run,
      probe: () => Promise.resolve(200),
      portInUse: () => Promise.resolve(false),
      socket: { path: '/var/run/docker.sock', runtime: 'engine' },
      packageRoot,
      sleep: () => Promise.resolve(),
    },
  );

const imageRmCalls = (calls: string[][]) =>
  calls.filter((argv) => argv.slice(0, 3).join(' ') === 'docker image rm');

describe('server down on Docker Compose', () => {
  test('stops the project with its volumes and removes the recorded files', async () => {
    await installed();
    const { calls, run } = runner(() => ({}));
    const result = await serverDown({}, { run });

    const stopped = calls.find((argv) => argv[1] === 'compose') ?? [];
    expect(stopped.slice(0, 2)).toStrictEqual(['docker', 'compose']);
    expect(stopped).toContain('down');
    expect(stopped).toContain('--volumes');
    expect(stopped).toContain('--remove-orphans');
    expect(result).toMatchObject({ runtime: 'compose', removed: true, profile_removed: true });
    expect(await pathExists(serverStatePath())).toBe(false);
    expect(await pathExists(composeFile())).toBe(false);
    expect(await pathExists(composeEnvFile())).toBe(false);
  });

  test('removes the run containers and networks it labelled, and lists no other server’s', async () => {
    await installed();
    const container = (id: string, server: string) => ({
      Id: id,
      Config: { Labels: { 'com.malm.server': server } },
      Mounts: [],
      NetworkSettings: { Networks: {} },
    });
    const { calls, run } = runner((argv) => {
      if (argv.includes('label=com.malm.evaluation-run')) {
        return { stdout: 'abc123\ndef456\n' };
      }
      if (argv[1] === 'inspect') {
        return {
          stdout: JSON.stringify([
            container('abc123', 'malm-server'),
            container('def456', 'other'),
          ]),
        };
      }
      return argv[1] === 'network' && argv[2] === 'ls' ? { stdout: 'malm-review-1\n' } : {};
    });
    await serverDown({}, { run });
    expect(calls.slice(3)).toStrictEqual([
      ['docker', 'ps', '--all', '--quiet', '--filter', 'label=com.malm.evaluation-run'],
      ['docker', 'inspect', 'abc123', 'def456'],
      [
        'docker',
        'network',
        'ls',
        '--format',
        '{{.Name}}',
        '--filter',
        'label=com.malm.server=malm-server',
      ],
      ['docker', 'rm', '--force', 'abc123'],
      ['docker', 'network', 'rm', 'malm-review-1'],
    ]);
  });

  test('deletes the recorded Malm images and counts only what is gone', async () => {
    await installed();
    const { calls, run } = runner((argv) => {
      const command = argv.slice(0, 3).join(' ');
      if (command === 'docker image inspect') {
        return { stdout: '1000000000\n' };
      }
      return command === 'docker image rm' && argv.at(-1) === releaseDigests.controller
        ? { code: 1, stderr: 'image is being used by a running container' }
        : {};
    });
    const result = await serverDown({ removeImages: true }, { run });

    expect(imageRmCalls(calls).map((argv) => argv.at(-1))).toStrictEqual([
      releaseDigests.api,
      releaseDigests.controller,
      releaseDigests.compute,
    ]);
    expect(result).toMatchObject({
      images: { removed: 2, bytes: 2_000_000_000 },
      warnings: [expect.stringContaining('being used')],
    });
  });

  test('reports nothing to remove when this machine records no server', async () => {
    const { calls, run } = runner(() => ({}));
    const result = await serverDown({}, { run });
    expect(result).toMatchObject({ runtime: 'compose', removed: false });
    // Only the two ownership questions.
    expect(calls.map((argv) => argv[1])).toStrictEqual(['ps', 'volume']);
  });

  test('stops a project whose values file is gone', async () => {
    await installed();
    const { rm } = await import('node:fs/promises');
    await rm(composeEnvFile());
    const { calls, run } = runner(() => ({}));
    await serverDown({}, { run });

    const stopped = calls.find((argv) => argv[1] === 'compose') ?? [];
    expect(stopped).toContain('down');
    expect(stopped).not.toContain('--env-file');
  });
});

describe('server reset on Docker Compose', () => {
  test('refuses before removing anything when there is no source to install from', async () => {
    await installed();
    // A running project keeps its port, so no real port is probed.
    const { calls, run } = runner(
      (argv) =>
        dockerInfo(argv) ??
        // A running project this home created.
        (argv[1] === 'ps' ? { stdout: `${composeDirectory()}\n` } : {}),
    );
    // No release manifest and no checkout above `cwd`: a source-built server, reset from elsewhere.
    await expect(composeReset({ yes: true }, { run, cwd: home })).rejects.toMatchObject({
      code: 'SOURCE_NOT_FOUND',
    });
    expect(calls.filter((argv) => argv.includes('down'))).toStrictEqual([]);
    expect(await pathExists(serverStatePath())).toBe(true);
    expect(await pathExists(composeFile())).toBe(true);
    expect(await pathExists(composeEnvFile())).toBe(true);
  });
});
