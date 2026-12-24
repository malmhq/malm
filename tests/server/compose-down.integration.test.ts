import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, test, vi } from 'vitest';
import { runProcess } from '../../apps/cli/src/server/process.ts';

// Opt in explicitly: needs Docker and a first-run image pull.
const skip = process.env['MALM_GRADING_CONTAINER_TEST'] !== '1';

const image =
  'mirror.gcr.io/library/node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb';
const execute = promisify(execFile);
const docker = async (...args: string[]) =>
  (await execute('docker', args, { timeout: 120_000 })).stdout.split('\n').filter(Boolean);

/** Everything this test makes carries its own mark, and the command under test lists nothing else. */
const id = randomUUID().slice(0, 8);
const mark = `com.malm.test=${id}`;
const project = `malm-down-test-${id}`;

const network = async (name: string, labels: string[]) => {
  await docker('network', 'create', ...labels.flatMap((l) => ['--label', l]), `${name}-${id}`);
};

const container = async (
  name: string,
  labels: string[],
  { on = 'none', mount }: { on?: string; mount?: string } = {},
) => {
  await docker(
    'run',
    '--detach',
    '--name',
    `${name}-${id}`,
    ...[mark, ...labels].flatMap((l) => ['--label', l]),
    '--network',
    on === 'none' ? on : `${on}-${id}`,
    ...(mount ? ['--mount', `type=bind,src=${mount},dst=/evidence,readonly`] : []),
    image,
    'sleep',
    '600',
  );
};

const left = async () =>
  [
    ...(await docker('ps', '--all', '--filter', `label=${mark}`, '--format', '{{.Names}}')),
    ...(await docker('network', 'ls', '--filter', `label=${mark}`, '--format', '{{.Name}}')),
  ]
    .map((name) => name.slice(0, -id.length - 1))
    .sort((a, b) => a.localeCompare(b));

let scratch: string | undefined;

afterAll(async () => {
  if (skip) {
    return;
  }
  const containers = await docker('ps', '--all', '--quiet', '--filter', `label=${mark}`);
  if (containers.length) {
    await docker('rm', '--force', ...containers);
  }
  const networks = await docker('network', 'ls', '--quiet', '--filter', `label=${mark}`);
  if (networks.length) {
    await docker('network', 'rm', ...networks);
  }
  if (scratch) {
    await rm(scratch, { recursive: true, force: true });
  }
});

test.skipIf(skip)(
  'server down removes its own runs and leaves another server’s running',
  async () => {
    scratch = await realpath(await mkdtemp(join(tmpdir(), 'malm-down-')));
    const [mine, theirs] = ['mine', 'theirs'].map((name) => join(scratch ?? '', name));
    const evidence = async (home = '') => {
      const directory = join(home, 'server', 'controller', 'analyses', 'evidence');
      await mkdir(directory, { recursive: true });
      return directory;
    };
    vi.stubEnv('MALM_HOME', mine);
    vi.stubEnv('MALM_COMPOSE_PROJECT', project);
    const { composeFile } = await import('../../apps/cli/src/server/compose/project.ts');
    const { serverDown } = await import('../../apps/cli/src/server/compose/down.ts');
    await mkdir(dirname(composeFile()), { recursive: true });
    await writeFile(composeFile(), `services:\n  unused:\n    image: ${image}\n`);

    const run = 'com.malm.evaluation-run=same-run';
    const own = `com.malm.server=${project}`;
    const other = `com.malm.server=other-${id}`;
    // What each server labels now.
    await network('own-net', [mark, run, own]);
    await container('own-trial', [run, own]);
    await network('other-net', [mark, run, other]);
    await container('other-trial', [run, other]);
    // What an older version left: no server mark, so only the files a run mounts name its server.
    await network('malm-review-old', [mark, run]);
    await container('old-proxy', [run], { on: 'malm-review-old' });
    await container('old-reviewer', [run], {
      on: 'malm-review-old',
      mount: await evidence(mine),
    });
    await container('old-trial', [
      run,
      `com.docker.compose.project.working_dir=${await evidence(mine)}`,
    ]);
    await network('malm-review-other-old', [mark, run]);
    await container('other-old-proxy', [run], { on: 'malm-review-other-old' });
    await container('other-old-reviewer', [run], {
      on: 'malm-review-other-old',
      mount: await evidence(theirs),
    });

    const result = await serverDown(
      {},
      {
        run: (argv, options) =>
          runProcess(
            argv[1] === 'ps' || (argv[1] === 'network' && argv[2] === 'ls')
              ? [...argv, '--filter', `label=${mark}`]
              : argv,
            options,
          ),
      },
    );

    expect(await left()).toStrictEqual([
      'malm-review-other-old',
      'other-net',
      'other-old-proxy',
      'other-old-reviewer',
      'other-trial',
    ]);
    expect(result.warnings).toStrictEqual([]);
  },
  300_000,
);
