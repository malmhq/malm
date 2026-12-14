import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createTaskEnforcement, taskPidLimit } from '@malm/eval-contracts';
import { writeComposeFiles } from './trial-compose.ts';
import type { WriteJobInput } from './job-config.types.ts';

test('a bounded trial sandbox is written with the admitted process limit', async () => {
  const task = await mkdtemp(join(tmpdir(), 'trial-compose-'));
  const profile = createTaskEnforcement({
    concurrency: 1,
    cpu_millis: 1000,
    memory_mib: 1792,
    disk_mib: 1024,
    pids: taskPidLimit(1),
    timeout_seconds: 0,
  });
  await writeComposeFiles(
    {
      executionId: 'run',
      candidate: { runtime: { image_id: 'sha256:image' } },
      taskDirectories: [task],
    } as unknown as WriteJobInput,
    { profile, securityProfile: 'apparmor-v1', environment: {} },
  );
  const compose = JSON.parse(
    await readFile(join(task, 'environment', 'docker-compose.yaml'), 'utf8'),
  ) as { services: { main: { pids_limit: number } } };
  expect(compose.services.main.pids_limit).toBe(profile.main.pids);
});
