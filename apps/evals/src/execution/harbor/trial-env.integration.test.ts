import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { enumerateTrials, evalConfigSchema, trialEnvCarrier } from '@malm/eval-contracts';
import { expect, test, vi } from 'vitest';
import { candidate, config } from '../rerun.fixture.ts';

vi.doMock('../../runtime-file.ts', () => ({
  evaluationRuntimeFile: (path: string) =>
    fileURLToPath(new URL(`../../${path.replace(/\.mjs$/u, '.ts')}`, import.meta.url)),
}));
const { writeJobConfig } = await import('./write-job-config.ts');

const execute = promisify(execFile);
// The same digest-pinned Node base as container-check.integration.test.ts.
const baseImage =
  'mirror.gcr.io/library/node:22.23.5-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb';

// Opt in explicitly: needs Docker and a first-run image pull.
const skip = process.env['MALM_GRADING_CONTAINER_TEST'] !== '1';

const docker = (env: NodeJS.ProcessEnv, ...args: string[]) =>
  execute('docker', args, { env, maxBuffer: 8 * 1024 ** 2, timeout: 120_000 });

test.skipIf(skip)(
  'a trial secret named like a provider credential reaches a real Docker trial under its own name',
  async () => {
    await docker(process.env, 'pull', baseImage);
    const { stdout: imageId } = await docker(
      process.env,
      'image',
      'inspect',
      '--format',
      '{{.Id}}',
      baseImage,
    );
    const eval_ = evalConfigSchema.parse({
      ...config,
      env: { ...config.env, SI_API_KEY: { secret: 'trial-secret' } },
    });
    const directory = await mkdtemp(join(tmpdir(), 'malm-trial-env-'));
    const task = join(directory, 'task');
    try {
      await writeJobConfig({
        directory,
        workspaceDirectory: directory,
        attempts: enumerateTrials('eval-test', eval_),
        evidenceDirectory: directory,
        executionId: 'eval-test',
        config: eval_,
        candidate: {
          ...candidate,
          runtime: { ...candidate.runtime, image_id: imageId.trim() },
        },
        taskDirectories: [task],
      });
      // The launcher holds the sandbox provider's own key under the native name.
      const launcher = {
        ...process.env,
        SI_API_KEY: 'synthetic-provider-value',
        [trialEnvCarrier('SI_API_KEY')]: 'synthetic-trial-value',
      };
      const compose = [
        'compose',
        '--project-name',
        `malm-trial-env-${randomUUID()}`,
        '--file',
        join(task, 'environment/docker-compose.yaml'),
      ];
      try {
        const { stdout } = await docker(
          launcher,
          ...compose,
          'run',
          '--rm',
          '--no-deps',
          'main',
          'printenv',
          'SI_API_KEY',
        );
        expect(stdout.trim()).toBe('synthetic-trial-value');
      } finally {
        await docker(launcher, ...compose, 'down');
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  },
  300_000,
);
