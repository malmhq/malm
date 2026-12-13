import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { required, serverError } from '../failures.ts';
import { apiBuildImage, apiContentTag, apiImageRepository } from '../images.ts';
import type { runProcess } from '../process.ts';

export const buildApiImage = async (run: typeof runProcess, source: string): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-api-'));
  const output = join(directory, 'artifacts');
  try {
    required(
      await run(
        ['bash', join(source, 'apps/api/scripts/build-local-artifacts.sh'), 'api', output],
        {
          cwd: source,
        },
      ),
      'IMAGE_BUILD_FAILED',
      'Building the API artifact failed.',
      'Check Docker and its Buildx plugin, then run malm server up again to rebuild.',
      { stage: 'build' },
    );
    required(
      await run([
        'docker',
        'build',
        '--file',
        join(source, 'apps/api/Dockerfile'),
        '--tag',
        apiBuildImage,
        join(output, 'api-artifact'),
      ]),
      'IMAGE_BUILD_FAILED',
      'Building the API image failed.',
      'See the reported stderr lines, then repeat malm server up to rebuild.',
      { stage: 'docker_build' },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

/**
 * Tag the build by content, so a re-run that produced a different image gets a
 * different tag and Compose recreates the services from the rebuilt image.
 */
export const imageContentTag = async (
  run: typeof runProcess,
  image: string = apiBuildImage,
): Promise<string> => {
  const inspected = required(
    await run(['docker', 'image', 'inspect', '--format', '{{.Id}}', image]),
    'IMAGE_BUILD_FAILED',
    'The API image was built without an inspectable ID.',
    'Repeat malm server up to rebuild the image.',
    { stage: 'inspect' },
  );
  const imageId = inspected.stdout.trim();
  if (!/^sha256:[a-f0-9]{64}$/u.test(imageId)) {
    throw serverError(
      'IMAGE_BUILD_FAILED',
      'The API image ID was not a content digest.',
      'Repeat malm server up to rebuild the image.',
      { stage: 'inspect' },
    );
  }
  const tag = apiContentTag(imageId);
  required(
    await run(['docker', 'tag', image, `${apiImageRepository}:${tag}`]),
    'IMAGE_BUILD_FAILED',
    'The API image could not be tagged with its content.',
    'Repeat malm server up to rebuild the image.',
    { stage: 'tag' },
  );
  return tag;
};
