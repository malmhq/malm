import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { required } from './failures.ts';
import type { BuildSteps } from './build-progress.ts';
import { CliError, type CliErrorCode } from '../errors.ts';
import {
  computeBuildImage,
  computeImageRepository,
  contentImageTag,
  controllerBuildImage,
  controllerImageRepository,
} from './images.ts';
import type { runProcess } from './process.ts';
import { serverDirectory } from './state.ts';

const manifestPattern = /^[a-f0-9]{64}$/u;
const digestPattern = /^sha256:[a-f0-9]{64}$/u;
/** The script's exit status when its compute image build fails. */
const computeBuildExitCode = 3;

type Run = typeof runProcess;
/** The content tag for a freshly built image, so a rebuild pushes a new digest. */
export const tagImageByContent = async (
  run: Run,
  options: { buildImage: string; repository: string; code: CliErrorCode; name: string },
): Promise<string> => {
  const inspected = required(
    await run(['docker', 'image', 'inspect', '--format', '{{.Id}}', options.buildImage]),
    {
      code: options.code,
      message: `The local ${options.name} image was built without an inspectable ID.`,
      hint: 'Run malm server up again to rebuild the image.',
      details: { stage: 'inspect' },
    },
  );
  const imageId = inspected.stdout.trim();
  if (!digestPattern.test(imageId)) {
    throw new CliError({
      code: options.code,
      message: `The local ${options.name} image ID was not a content digest.`,
      hint: 'Run malm server up again to rebuild the image.',
      details: { stage: 'inspect' },
    });
  }
  const tag = contentImageTag(imageId);
  required(await run(['docker', 'tag', options.buildImage, `${options.repository}:${tag}`]), {
    code: options.code,
    message: `The local ${options.name} image could not be tagged with its content.`,
    hint: 'Run malm server up again to rebuild the image.',
    details: { stage: 'tag' },
  });
  return tag;
};

/** Build the controller image with the repository's own script, then tag it by content. */
const buildController = async (
  run: Run,
  options: { source: string; directory: string },
): Promise<string> => {
  const { source, directory } = options;
  const built = await run(
    [
      'bash',
      join(source, 'apps/api/scripts/build-controller-image.sh'),
      '--image',
      controllerBuildImage,
      '--compute-image',
      computeBuildImage,
      '--no-runtime-images',
      '--artifact-dir',
      directory,
    ],
    { cwd: source },
  );
  if (built.code === computeBuildExitCode) {
    required(built, {
      code: 'COMPUTE_IMAGE_BUILD_FAILED',
      message: 'Building the compute image failed.',
      hint: 'See the reported stderr lines, then run malm server up again to rebuild.',
      details: { stage: 'build' },
    });
  }
  required(built, {
    code: 'CONTROLLER_IMAGE_BUILD_FAILED',
    message: 'Building the controller image failed.',
    hint: 'Check Docker and its Buildx plugin, then run malm server up again to rebuild the image.',
    details: { stage: 'build' },
  });
  return tagImageByContent(run, {
    buildImage: controllerBuildImage,
    repository: controllerImageRepository,
    code: 'CONTROLLER_IMAGE_BUILD_FAILED',
    name: 'controller',
  });
};

/** Read the runtime identity the controller and the compute image share. */
const runtimeManifest = async (artifact: string): Promise<string> => {
  let contents: string;
  try {
    contents = (await readFile(join(artifact, 'build-manifest.sha256'), 'utf8')).trim();
  } catch {
    throw new CliError({
      code: 'COMPUTE_IMAGE_BUILD_FAILED',
      message: 'The evaluation runtime manifest could not be read.',
      hint: 'Run malm server up again to rebuild the controller and evaluation artifacts.',
      details: { stage: 'manifest' },
    });
  }
  if (!manifestPattern.test(contents)) {
    throw new CliError({
      code: 'COMPUTE_IMAGE_BUILD_FAILED',
      message: 'The evaluation runtime manifest is not a SHA-256 digest.',
      hint: 'Run malm server up again to rebuild the evaluation artifact.',
      details: { stage: 'manifest' },
    });
  }
  return contents;
};

/** Tag the compute image the controller build script built from the artifact. */
const buildCompute = async (
  run: Run,
  artifact: string,
): Promise<{ tag: string; runtimeSha256: string }> => {
  const runtimeSha256 = await runtimeManifest(artifact);
  return {
    tag: await tagImageByContent(run, {
      buildImage: computeBuildImage,
      repository: computeImageRepository,
      code: 'COMPUTE_IMAGE_BUILD_FAILED',
      name: 'compute',
    }),
    runtimeSha256,
  };
};

/**
 * Build the controller and compute images for a local Compose install. There is
 * no registry to push to: the tags stay on the host's Docker, and the compose
 * project names them directly.
 */
export const buildControllerImagesLocally = async (options: {
  run: Run;
  source: string;
  step: BuildSteps;
}): Promise<{ controller: string; compute: string; runtime_sha256: string }> => {
  const { run, source, step } = options;
  // The Compose install has not created the server directory yet at this point.
  await mkdir(serverDirectory(), { recursive: true, mode: 0o700 });
  const artifacts = await mkdtemp(join(serverDirectory(), 'build-'));
  try {
    const controllerTag = await step('malm-controller', 1, () =>
      buildController(run, { source, directory: artifacts }),
    );
    const compute = await step('malm-compute', 1, () =>
      buildCompute(run, join(artifacts, '.local/eval-artifact')),
    );
    return {
      controller: `${controllerImageRepository}:${controllerTag}`,
      compute: `${computeImageRepository}:${compute.tag}`,
      runtime_sha256: compute.runtimeSha256,
    };
  } finally {
    await rm(artifacts, { recursive: true, force: true });
  }
};
