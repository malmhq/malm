import { EvaluationError } from '../../execution/errors.ts';
import { preparationErrors } from '../errors.ts';
import { readFile } from 'node:fs/promises';
import { parseJson } from '@malm/contracts';
import { runtimeImagesSchema, type RuntimeImage } from '@malm/eval-contracts';
import { evaluationRuntimeFile } from '../../runtime-file.ts';
import { executePreparationDocker } from '../docker/runner.ts';

export const imageExists = async (image: string): Promise<boolean> => {
  const result = await executePreparationDocker([
    'image',
    'ls',
    '--quiet',
    '--filter',
    `reference=${image}`,
  ]);
  return result.stdout.trim().length > 0;
};

// Where `.github/scripts/build-server-images.sh` publishes every release's runtime images.
const publishedRepository = 'ghcr.io/malmhq/malm-runtime';

/**
 * Pull and tag the release's published copy of this image. The local tag hashes every file
 * of the recipe, so a source run or a changed file never matches. False means build it here.
 */
export const pullReleasedImage = async (image: string, signal?: AbortSignal): Promise<boolean> => {
  try {
    const { images } = await readRuntimeImages();
    const released = images.find((entry) => entry.reference === image);
    if (!released) {
      return false;
    }
    const source = `${publishedRepository}@${released.image_id}`;
    await executePreparationDocker(['pull', '--quiet', source], signal ? { signal } : {});
    await executePreparationDocker(['tag', source, image]);
    return true;
  } catch {
    // No catalog, no network or no such digest: the local build still works.
    return false;
  }
};

/** Read the catalog sealed into this worker release, never a mutable registry tag. */
export const readRuntimeImages = async () => {
  const bytes = await readFile(evaluationRuntimeFile('preparation/runtime/runtime-images.json'));
  if (bytes.length > 1024 ** 2) {
    throw new EvaluationError(preparationErrors.runtimeCatalogTooLarge());
  }
  const catalog = runtimeImagesSchema.parse(parseJson(bytes.toString('utf8')));
  const platform = `linux/${process.arch === 'arm64' ? 'arm64' : 'amd64'}`;
  if (catalog.platform !== platform) {
    throw new EvaluationError(preparationErrors.runtimeCatalogArchitecture());
  }
  return catalog;
};

/** Select the smallest supported runtime containing every requested pinned client. */
export const selectRuntimeImage = (
  images: readonly RuntimeImage[],
  kind: RuntimeImage['kind'],
  installations: readonly string[],
) => {
  const image = images
    .filter(
      (entry) =>
        entry.kind === kind && installations.every((id) => entry.installations.includes(id)),
    )
    .toSorted((left, right) => left.installations.length - right.installations.length)[0];
  if (!image) {
    throw new EvaluationError(preparationErrors.runtimeMissing(kind, installations));
  }
  return image;
};

/** Require the exact loaded image; hosted preparation cannot rebuild platform runtimes. */
export const requireRuntimeImage = async (image: RuntimeImage) => {
  const inspected = await executePreparationDocker([
    'image',
    'inspect',
    '--format',
    '{{.Id}}',
    image.image_id,
  ]);
  if (inspected.stdout.trim() !== image.image_id) {
    throw new EvaluationError(preparationErrors.runtimeImageChanged(image.reference));
  }
};
