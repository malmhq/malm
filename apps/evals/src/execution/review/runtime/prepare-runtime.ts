import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EvalAgent } from '@malm/eval-contracts';
import { installLines, runtimeScripts } from '../../../preparation/runtime/build-image.ts';
import { codexInstallation, codexVersion } from '../../../agents/codex/installation.ts';
import { claudeInstallation, claudeVersion } from '../../../agents/claude/installation.ts';
import { opencodeInstallation, opencodeVersion } from '../../../agents/opencode/installation.ts';
import { evaluationRuntimeFile } from '../../../runtime-file.ts';
import type { PreparationOptions } from '../../../preparation/prepare.schema.ts';
import {
  withPreparationDocker,
  currentPreparationDocker,
} from '../../../preparation/docker/context.ts';
import { executePreparationDocker as execute } from '../../../preparation/docker/runner.ts';
import { reviewRuntimeSchema } from '../review-runtime.schema.ts';
import {
  pullReleasedImage,
  readRuntimeImages,
  requireRuntimeImage,
  selectRuntimeImage,
} from '../../../preparation/runtime/runtime-images.ts';
import { EvaluationError } from '../../errors.ts';
import { reviewFailures } from '../errors.ts';

type PrepareOptions = {
  signal?: AbortSignal | undefined;
  preparation?: PreparationOptions | undefined;
  /** Use only the release catalog's image; never build or run it. */
  cachedOnly?: boolean;
};

/** Prepare a pinned reviewer image without using candidate images, services or credentials. */
export const prepareReviewRuntime = (
  reviewer: EvalAgent,
  signal?: AbortSignal,
  options: Omit<PrepareOptions, 'signal'> = {},
) => {
  const active = currentPreparationDocker();
  const owned = { signal, ...options, preparation: options.preparation ?? active?.preparation };
  return active
    ? prepareRuntime(reviewer, owned)
    : withPreparationDocker(options.preparation, () => prepareRuntime(reviewer, owned));
};

const reviewerClients = {
  claude: {
    installation: claudeInstallation,
    version: claudeVersion,
    npm: '@anthropic-ai/claude-code',
  },
  codex: { installation: codexInstallation, version: codexVersion, npm: '@openai/codex' },
  opencode: { installation: opencodeInstallation, version: opencodeVersion, npm: 'opencode-ai' },
};

/** One recipe identity shared by CI publication and hosted reviewer selection. */
export const reviewRuntimeRecipe = async (reviewer: EvalAgent) => {
  const { installation, version: clientVersion, npm } = reviewerClients[reviewer.harness];
  const clientPackage = `${npm}@${clientVersion}`;
  const files = [
    'provider/review-install.sh',
    'review-adapter.py',
    'runtime/model-proxy.py',
    'backends/opencode_backend.py',
  ];
  const [base, review, ...contents] = await Promise.all(
    [
      'preparation/runtime/runtime-base.Dockerfile',
      'execution/review/runtime/review.Dockerfile',
      ...files.map((file) => `execution/review/${file}`),
    ].map((file) => readFile(evaluationRuntimeFile(file), 'utf8')),
  );
  const marker = "# The reviewer's agent CLI layer.\n";
  if (review?.split(marker).length !== 2) {
    throw new EvaluationError(reviewFailures.reviewerRecipeMarkerMissing);
  }
  const scripts = await runtimeScripts([installation]);
  const dockerfile = [base, review.replace(marker, `${installLines(installation)}\n`)].join('\n');
  const hash = createHash('sha256')
    .update(process.arch)
    .update(clientPackage)
    .update(dockerfile)
    .update(JSON.stringify(scripts));
  contents.forEach((content) => hash.update(content));
  const image = `malm-judge:${hash.digest('hex')}`;
  return { clientVersion, clientPackage, files, dockerfile, scripts, image };
};

type ReviewRecipe = Awaited<ReturnType<typeof reviewRuntimeRecipe>>;

/** The release catalog's reviewer image, which must match this recipe and be loaded. */
const catalogImage = async (reviewer: EvalAgent, recipe: ReviewRecipe) => {
  const catalog = await readRuntimeImages();
  const selected = selectRuntimeImage(catalog.images, 'judge', [
    `${reviewer.harness}@${recipe.clientVersion}`,
  ]);
  if (selected.reference !== recipe.image) {
    throw new EvaluationError(reviewFailures.reviewerCatalogDiffers);
  }
  await requireRuntimeImage(selected);
  return selected.image_id;
};

// A cold build has taken 35 minutes on a busy machine, and Docker caches only finished steps.
const buildLimitMinutes = 60;

const buildImage = async (recipe: ReviewRecipe, signal: AbortSignal | undefined) => {
  signal?.throwIfAborted();
  const directory = await mkdtemp(join(tmpdir(), 'malm-review-build-'));
  const limit = AbortSignal.timeout(buildLimitMinutes * 60_000);
  try {
    await Promise.all([
      writeFile(join(directory, 'review.Dockerfile'), recipe.dockerfile),
      ...Object.entries(recipe.scripts).map(([name, script]) =>
        writeFile(join(directory, name), script),
      ),
      ...recipe.files.map((file) =>
        copyFile(
          evaluationRuntimeFile(`execution/review/${file}`),
          join(directory, file.split('/').at(-1) ?? file),
        ),
      ),
    ]);
    await execute(
      [
        'build',
        '--tag',
        recipe.image,
        '--file',
        join(directory, 'review.Dockerfile'),
        '--build-arg',
        `PACKAGE=${recipe.clientPackage}`,
        directory,
      ],
      {
        maxBuffer: 4 * 1024 * 1024,
        signal: AbortSignal.any([limit, ...(signal ? [signal] : [])]),
      },
    );
  } catch (error) {
    // Docker prints its error last, and a saved analysis keeps only the start of a cause.
    const dockerError =
      error instanceof Error ? error.message.trim().slice(-300) : 'Docker build failed';
    throw new EvaluationError(
      reviewFailures.reviewImageBuildFailed(
        limit.aborted
          ? `the Docker build was still running after ${String(buildLimitMinutes)} minutes. Free up CPU and check the network, then run it again.`
          : dockerError,
      ),
      { cause: error },
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
};

/** The image's coding client must report the pinned version, run without network as the malm user. */
const requireClientVersion = async (reviewer: EvalAgent, image: string, clientVersion: string) => {
  const version = await execute([
    'run',
    '--rm',
    '--network',
    'none',
    '--user',
    '1000:1000',
    '--env',
    'HOME=/home/malm',
    image,
    reviewer.harness,
    '--version',
  ]);
  if (!version.stdout.includes(clientVersion)) {
    throw new EvaluationError(reviewFailures.reviewerClientVersionDiffers);
  }
};

/** Build the recipe's image when it is missing; a pinned release image must already be loaded. */
const requireLoaded = async (
  recipe: ReviewRecipe,
  options: { image: string; pinned: boolean; signal: AbortSignal | undefined },
) => {
  const exists = await execute(['image', 'inspect', '--format', '{{.Id}}', options.image]).then(
    () => true,
    () => false,
  );
  if (exists) {
    return;
  }
  if (options.pinned) {
    throw new EvaluationError(reviewFailures.reviewerRuntimeUnavailable);
  }
  if (!(await pullReleasedImage(options.image, options.signal))) {
    await buildImage(recipe, options.signal);
  }
};

const prepareRuntime = async (reviewer: EvalAgent, options: PrepareOptions) => {
  const { signal, preparation, cachedOnly = false } = options;
  signal?.throwIfAborted();
  const recipe = await reviewRuntimeRecipe(reviewer);
  const pinned = Boolean(preparation) || cachedOnly;
  const image = pinned ? await catalogImage(reviewer, recipe) : recipe.image;
  await requireLoaded(recipe, { image, pinned, signal });
  signal?.throwIfAborted();
  const inspected = await execute(['image', 'inspect', '--format', '{{.Id}}', image]);
  if (!cachedOnly) {
    await requireClientVersion(reviewer, image, recipe.clientVersion);
  }
  return reviewRuntimeSchema.parse({
    image_id: inspected.stdout.trim(),
    client_version: recipe.clientVersion,
    rewardkit_version: '0.2.3',
  });
};
