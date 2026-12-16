import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { evalConfigSchema } from '@malm/eval-contracts';
import { expect, test } from 'vitest';
import { config } from '../rerun.fixture.ts';
import { writeScenarioPreparation } from './scenario-preparation.ts';

const execute = promisify(execFile);
// The same digest-pinned Node base as container-check.integration.test.ts.
const baseImage =
  'mirror.gcr.io/library/node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb';

// Opt in explicitly: needs Docker and a first-run image pull.
const skip = process.env['MALM_GRADING_CONTAINER_TEST'] !== '1';

const docker = (...args: string[]) =>
  execute('docker', args, { maxBuffer: 8 * 1024 ** 2, timeout: 120_000 });

/** Stage with the deployed controller's umask, copy into a container and run setup.sh as Harbor's agent user. */
const prepareInContainer = async (
  files: Record<string, string>,
  preparation: { directory?: string; script?: string },
  inspect: string,
) => {
  const root = await mkdtemp(join(tmpdir(), 'malm-preparation-container-'));
  const container = `malm-preparation-${randomUUID()}`;
  const previousUmask = process.umask(0o027);
  try {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(root, 'eval', path, '..'), { recursive: true });
      await writeFile(join(root, 'eval', path), text, { mode: 0o644 });
    }
    const scenario = evalConfigSchema.parse({
      ...config,
      scenarios: [{ ...config.scenarios[0], id: 'prepare', preparation }],
    }).scenarios[0];
    expect.assert(scenario);
    await writeScenarioPreparation({
      evaluationDirectory: join(root, 'eval'),
      evidenceDirectory: join(root, 'evidence'),
      taskDirectory: join(root, 'task'),
      scenario,
    });
    process.umask(previousUmask);

    await docker(
      'run',
      '-d',
      '--name',
      container,
      '--user',
      '0',
      '--entrypoint',
      'sleep',
      baseImage,
      '600',
    );
    await docker(
      'exec',
      container,
      'sh',
      '-c',
      'mkdir -p /logs/agent /workspace && chmod 777 /logs/agent',
    );
    await docker('cp', `${join(root, 'task/steps/task/workdir')}/.`, `${container}:/workspace`);
    const asAgent = (...command: string[]) =>
      docker('exec', '--user', '1000:1000', '--workdir', '/workspace', container, ...command);
    await asAgent('bash', 'setup.sh');
    return (await asAgent('bash', '-c', inspect)).stdout;
  } finally {
    process.umask(previousUmask);
    await docker('rm', '-f', container).catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  }
};

test(
  'preparation.script runs as the sandbox user under a restrictive controller umask (requires Docker)',
  { skip, timeout: 5 * 60_000 },
  async () => {
    const output = await prepareInContainer(
      { 'prepare.sh': '#!/usr/bin/env bash\nprintf prepared > /logs/agent/script-output.txt\n' },
      { script: 'prepare.sh' },
      'cat /logs/agent/script-output.txt',
    );
    expect(output).toBe('prepared');
  },
);

test(
  'preparation.directory files are readable by the sandbox user under a restrictive controller umask (requires Docker)',
  { skip, timeout: 5 * 60_000 },
  async () => {
    const output = await prepareInContainer(
      {
        'inputs/a.txt': 'alpha',
        'inputs/nested/b.txt': 'beta',
        'prepare.sh': '#!/usr/bin/env bash\ncat files/nested/b.txt files/a.txt 2>/dev/null; true\n',
      },
      { directory: 'inputs', script: 'prepare.sh' },
      'cat a.txt nested/b.txt',
    );
    expect(output).toBe('alphabeta');
  },
);
