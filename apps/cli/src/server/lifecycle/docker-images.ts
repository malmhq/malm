import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliError } from '../../errors.ts';
import { required } from '../failures.ts';
import { apiBuildImage, apiContentTag, apiImageRepository } from '../images.ts';
import type { runProcess } from '../process.ts';

/** The artifact script's exit status when the source is not a usable Git checkout. */
const notGitCheckoutExitCode = 4;

export const buildApiImage = async (run: typeof runProcess, source: string): Promise<void> => {
  const directory = await mkdtemp(join(tmpdir(), 'malm-api-'));
  const output = join(directory, 'artifacts');
  try {
    const built = await run(
      ['bash', join(source, 'apps/api/scripts/build-local-artifacts.sh'), 'api', output],
      { cwd: source },
    );
    required(built, {
      code: 'IMAGE_BUILD_FAILED',
      ...(built.code === notGitCheckoutExitCode
        ? {
            message: `${source} is not a Git checkout with a populated index, so it cannot be built.`,
            hint: 'A downloaded or git archive copy has no .git folder. Clone the repository (git clone https://github.com/malmhq/malm.git) and pass --source <checkout>.',
          }
        : {
            message: 'Building the API artifact failed.',
            hint: 'Check Docker and its Buildx plugin, then run malm server up again to rebuild.',
          }),
      details: { stage: 'build' },
    });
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
      {
        code: 'IMAGE_BUILD_FAILED',
        message: 'Building the API image failed.',
        hint: 'See the reported stderr lines, then repeat malm server up to rebuild.',
        details: { stage: 'docker_build' },
      },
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
    {
      code: 'IMAGE_BUILD_FAILED',
      message: 'The API image was built without an inspectable ID.',
      hint: 'Repeat malm server up to rebuild the image.',
      details: { stage: 'inspect' },
    },
  );
  const imageId = inspected.stdout.trim();
  if (!/^sha256:[a-f0-9]{64}$/u.test(imageId)) {
    throw new CliError({
      code: 'IMAGE_BUILD_FAILED',
      message: 'The API image ID was not a content digest.',
      hint: 'Repeat malm server up to rebuild the image.',
      details: { stage: 'inspect' },
    });
  }
  const tag = apiContentTag(imageId);
  required(await run(['docker', 'tag', image, `${apiImageRepository}:${tag}`]), {
    code: 'IMAGE_BUILD_FAILED',
    message: 'The API image could not be tagged with its content.',
    hint: 'Repeat malm server up to rebuild the image.',
    details: { stage: 'tag' },
  });
  return tag;
};
