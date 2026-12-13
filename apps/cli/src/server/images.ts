export const apiImageRepository = 'malm/api';

/** The local build tag, distinct from the `development` tag a contributor's own image builds use. */
export const apiBuildImage = `${apiImageRepository}:local-server`;

/** The controller and evaluation-runtime images Docker Compose runs. */
export const controllerImageRepository = 'malm/controller';
export const controllerBuildImage = `${controllerImageRepository}:local-server`;
export const computeImageRepository = 'malm/eval/compute';
export const computeBuildImage = `${computeImageRepository}:local-server`;

/** Docker tag for a built image, derived from its content-addressed image ID. */
export const contentImageTag = (imageId: string): string =>
  `sha-${imageId.slice('sha256:'.length, 19)}`;

/**
 * The API image's content tag; the controller and compute images use the same scheme.
 * @alias
 */
export const apiContentTag = contentImageTag;

/** Every repository `malm server up` builds; `malm server down --remove-images` deletes their tags. */
export const localImageRepositories = [
  apiImageRepository,
  controllerImageRepository,
  computeImageRepository,
];
