import { composeProject } from './compose/project.ts';

export const apiImageRepository = 'malm/api';

/**
 * The local build tag, distinct from the `development` tag a contributor's own image builds use.
 * It names the Compose project, so two stacks building at once never retag each other's image
 * between the build and its content tag.
 */
const buildTag = `local-server-${composeProject}`;
export const apiBuildImage = `${apiImageRepository}:${buildTag}`;

/** The controller and evaluation-runtime images Docker Compose runs. */
export const controllerImageRepository = 'malm/controller';
export const controllerBuildImage = `${controllerImageRepository}:${buildTag}`;
export const computeImageRepository = 'malm/eval/compute';
export const computeBuildImage = `${computeImageRepository}:${buildTag}`;

/** Docker tag for a built image, derived from its content-addressed image ID. */
export const contentImageTag = (imageId: string): string =>
  `sha-${imageId.slice('sha256:'.length, 19)}`;

/**
 * The API image's content tag; the controller and compute images use the same scheme.
 * @alias
 */
export const apiContentTag = contentImageTag;
