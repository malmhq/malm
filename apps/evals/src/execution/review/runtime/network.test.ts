import { expect, test, vi } from 'vitest';
import { labelArguments } from '../docker-arguments.ts';
import { openReviewNetwork } from './network.ts';

const docker = vi.hoisted<{ calls: string[][] }>(() => ({ calls: [] }));
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  const execFile = Object.assign(() => undefined, {
    [promisify.custom]: (_file: string, args: string[]) => {
      docker.calls.push(args);
      return Promise.resolve({ stdout: '', stderr: '' });
    },
  });
  return { execFile };
});

test('the review network and proxy carry the run label so server down can remove them', async () => {
  await openReviewNetwork(
    { image_id: 'image', client_version: '2.1.284', rewardkit_version: '0.2.3' },
    {
      harness: 'claude',
      model: 'anthropic/fixture',
      host: 'anthropic' as const,
      auth: { kind: 'api-key', key_env: 'TEST_KEY' },
    },
    { label: labelArguments('analysis-1', '/scratch/malm-review-attempt-1') },
  );
  const label = 'com.malm.evaluation-run=analysis-1';
  const create = docker.calls.find((args) => args[0] === 'network' && args[1] === 'create');
  const proxy = docker.calls.find((args) => args[0] === 'create');
  expect(create).toContain(label);
  expect(proxy).toContain(label);
});
