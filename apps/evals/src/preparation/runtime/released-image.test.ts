import { appendFile, cp, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, expect, test, vi } from 'vitest';

const execute = vi.hoisted(() =>
  vi.fn<(args: string[]) => Promise<{ stdout: string; stderr: string }>>(),
);
vi.mock('../docker/runner.ts', () => ({ executePreparationDocker: execute }));
import { ensureRuntimeImage, runtimeImageRecipe } from './build-image.ts';

const source = join(import.meta.dirname, '../..');
const digest = `sha256:${'a'.repeat(64)}`;
const published = `ghcr.io/malmhq/malm-runtime@${digest}`;
let runtime = '';

// A release: the runtime files plus a catalog naming the image they build.
beforeEach(async () => {
  runtime = await mkdtemp(join(tmpdir(), 'malm-runtime-'));
  await cp(join(source, 'preparation'), join(runtime, 'preparation'), { recursive: true });
  await mkdir(join(runtime, 'evidence/cli-recorder'), { recursive: true });
  await writeFile(join(runtime, 'evidence/cli-recorder/cli-recorder.mjs'), '//');
  vi.stubEnv('MALM_EVAL_RUNTIME_DIR', runtime);
  const sha256 = 'b'.repeat(64);
  const { image } = await runtimeImageRecipe();
  await writeFile(
    join(runtime, 'preparation/runtime/runtime-images.json'),
    JSON.stringify({
      schema_version: 1,
      platform: `linux/${process.arch === 'arm64' ? 'arm64' : 'amd64'}`,
      recipe_sha256: sha256,
      images: [
        {
          kind: 'agent',
          installations: ['claude@1.0.0'],
          reference: image,
          image_id: digest,
          unpacked_bytes: 1,
          image_bytes: 1,
          archive: { key: `runtime-images/objects/${sha256}.tar.gz`, sha256, bytes: 1 },
        },
      ],
    }),
  );
  execute.mockReset().mockResolvedValue({ stdout: '', stderr: '' });
});

const prepare = async () => {
  await ensureRuntimeImage(await mkdtemp(join(tmpdir(), 'malm-build-')));
  return execute.mock.calls.map(([args]) => args.slice(0, -1).join(' '));
};

test('a released recipe pulls and tags the published image instead of building', async () => {
  const { image } = await runtimeImageRecipe();
  await prepare();
  expect(execute.mock.calls.slice(1, -1)).toStrictEqual([
    [['pull', '--quiet', published], {}],
    [['tag', published, image]],
  ]);
});

test('a failed pull builds', async () => {
  execute.mockImplementation((args: string[]) =>
    args[0] === 'pull'
      ? Promise.reject(new Error('offline'))
      : Promise.resolve({ stdout: '', stderr: '' }),
  );
  expect((await prepare()).map((call) => call.split(' ')[0])).toStrictEqual([
    'image',
    'pull',
    'build',
    'image',
  ]);
});

test('a changed file never uses the published image', async () => {
  await appendFile(join(runtime, 'preparation/runtime/agents.Dockerfile'), '\n# changed\n');
  expect((await prepare()).map((call) => call.split(' ')[0])).toStrictEqual([
    'image',
    'build',
    'image',
  ]);
});
