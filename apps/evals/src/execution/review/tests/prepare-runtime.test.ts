import { expect, test, vi } from 'vitest';
import { opencodeVersion } from '../../../agents/opencode/installation.ts';

const execute = vi.hoisted(() => vi.fn());
vi.mock('../../../preparation/docker/runner.ts', () => ({ executePreparationDocker: execute }));
import { prepareReviewRuntime } from '../runtime/prepare-runtime.ts';

test('reviewer version inspection uses a non-root writable home with networking disabled', async () => {
  const imageId = `sha256:${'a'.repeat(64)}`;
  execute
    .mockResolvedValueOnce({ stdout: imageId, stderr: '' })
    .mockResolvedValueOnce({ stdout: imageId, stderr: '' })
    .mockResolvedValueOnce({ stdout: `${opencodeVersion}\n`, stderr: '' });
  const runtime = await prepareReviewRuntime({
    harness: 'opencode',
    model: 'deepseek/deepseek-flash',
    host: 'deepseek' as const,
    auth: { kind: 'api-key', key_env: 'DEEPSEEK_API_KEY' },
  });
  const image: unknown = expect.stringMatching(/^malm-judge:[a-f0-9]{64}$/u);
  expect(execute.mock.calls).toStrictEqual([
    [['image', 'inspect', '--format', '{{.Id}}', image]],
    [['image', 'inspect', '--format', '{{.Id}}', image]],
    [
      [
        'run',
        '--rm',
        '--network',
        'none',
        '--user',
        '1000:1000',
        '--env',
        'HOME=/home/malm',
        image,
        'opencode',
        '--version',
      ],
    ],
  ]);
  expect(runtime).toStrictEqual({
    image_id: imageId,
    client_version: opencodeVersion,
    rewardkit_version: '0.2.3',
  });
});

const claude = {
  harness: 'claude',
  model: 'anthropic/claude-sonnet-5-6',
  host: 'anthropic' as const,
  auth: { kind: 'api-key', key_env: 'ANTHROPIC_API_KEY' },
} as const;

/** No local image and no published one, so the reviewer image is built here and fails. */
const failingBuild = (error: Error) =>
  execute.mockImplementation((args: readonly string[]) =>
    Promise.reject(args[0] === 'build' ? error : new Error('No such image')),
  );

test('a reviewer build stopped by its time limit says so and what to do', async () => {
  const limit = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValue(AbortSignal.abort(new DOMException('timed out', 'TimeoutError')));
  failingBuild(new Error('The operation was aborted'));
  await expect(prepareReviewRuntime(claude)).rejects.toThrow(
    'The pinned review image could not be built: the Docker build was still running after 60 minutes. Free up CPU and check the network, then run it again.',
  );
  expect(limit.mock.calls).toStrictEqual([[3_600_000]]);
  limit.mockRestore();
});

test('a failed reviewer build reports the end of the Docker output, where the error is', async () => {
  failingBuild(
    new Error(`Command failed: docker build\n${'#7 progress\n'.repeat(200)}ERROR: no space left`),
  );
  const failure = await prepareReviewRuntime(claude).then(
    () => '',
    (error: unknown) => String(error),
  );
  expect(failure).toContain('ERROR: no space left');
  expect(failure.length).toBeLessThan(500);
});
