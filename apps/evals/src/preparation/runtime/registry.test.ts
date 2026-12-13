import { afterEach, expect, test, vi } from 'vitest';
import type * as runtimeImagesModule from './runtime-images.ts';

const host = vi.hoisted(() => {
  const imageId = `sha256:${'a'.repeat(64)}`;
  return {
    context: {},
    requireRuntimeImage: vi.fn(),
    imageId,
    catalog: {
      schema_version: 1 as const,
      platform: 'linux/amd64' as const,
      recipe_sha256: 'b'.repeat(64),
      images: [
        {
          kind: 'agent' as const,
          installations: new Array<string>(),
          reference: `malm-eval-runtime:${'a'.repeat(64)}`,
          image_id: imageId,
          unpacked_bytes: 1024,
          image_bytes: 1024,
          archive: {
            key: `runtime-images/objects/${'c'.repeat(64)}.tar.gz`,
            sha256: 'c'.repeat(64),
            bytes: 1024,
          },
        },
      ],
    },
  };
});

vi.mock('../docker/context.ts', () => ({
  currentPreparationDocker: () => host.context,
}));
vi.mock('./runtime-images.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof runtimeImagesModule>()),
  readRuntimeImages: () => Promise.resolve(host.catalog),
  requireRuntimeImage: host.requireRuntimeImage,
}));
import { ensureRuntimeImage, runtimeImageAgents } from './build-image.ts';

// The shared runtime image carries every agent CLI, whatever an evaluation selects.
host.catalog.images[0]?.installations.push(...runtimeImageAgents);

afterEach(() => {
  vi.unstubAllEnvs();
  host.requireRuntimeImage.mockReset();
});

test('pod mode returns the shared runtime image by digest without a Docker check', async () => {
  vi.stubEnv('MALM_PREPARATION_REGISTRY_HOST', 'registry.example:5000');
  expect(await ensureRuntimeImage('/tmp')).toStrictEqual({
    kind: 'docker',
    image: `registry.example:5000/malm/runtime/${'a'.repeat(64)}@${host.imageId}`,
    image_id: host.imageId,
    platform: 'linux/amd64',
    working_directory: '/workspace',
    agent_installations: runtimeImageAgents,
    runtime_digest: host.imageId,
  });
  expect(host.requireRuntimeImage.mock.calls).toStrictEqual([]);
});

test('pod mode refuses an unset registry host before any image is used', async () => {
  await expect(ensureRuntimeImage('/tmp')).rejects.toMatchObject({
    code: 'PREPARATION_POD_REGISTRY_UNCONFIGURED',
  });
  expect(host.requireRuntimeImage.mock.calls).toStrictEqual([]);
});
