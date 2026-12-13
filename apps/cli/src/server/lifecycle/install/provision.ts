import { buildApparmorNodeImage } from '../../apparmor.ts';
import { trackBuild } from '../../build-progress.ts';
import { buildAndPushControllerImages } from '../../controller-images.ts';
import { pullControllerImages } from '../../release-images.ts';
import { k3sImage, pushToolImage } from '../../images.ts';
import { ensureServerPki } from '../../pki.ts';
import type { K3dServerState } from '../../server.schema.ts';
import { startRuntimeImageDownload } from '../../runtime-images.ts';
import { writeServerState } from '../../state.ts';
import { activateCluster } from '../cluster.ts';
import { buildApiImage, imageContentTag, pullApiImage } from '../docker-images.ts';
import { dockerHasApparmor } from '../docker.ts';
import { network } from '../names.ts';
import type { InstallContext, InstallDependencies } from './context.ts';

type BuildRequest = {
  tag: string | undefined;
  sealRuntime: boolean;
  prefetched?: Promise<string> | undefined;
};

/** Create or resume the cluster and registry. */
export const provisionCluster = async (
  context: InstallContext,
): Promise<{ record: K3dServerState }> => {
  const { run, source, clusterExists, dependencies } = context;
  // Nodes are fixed at creation, so an AppArmor host always gets the parser-capable image.
  const nodeImage =
    !clusterExists && (await dockerHasApparmor(run))
      ? await buildApparmorNodeImage(run, source)
      : k3sImage;
  context.progress('cluster');
  // The registry serves TLS from its first start, so its certificates are
  // created before `registry create` mounts them.
  const { pki } = await ensureServerPki();
  const tag = dependencies.imageTag;
  const record = await activateCluster({
    run,
    socket: context.socket,
    port: context.port,
    existing: context.existing,
    clusterExists,
    registryExists: context.registryExists,
    nodeImage,
    ...(tag === undefined ? {} : { tag }),
    admin: context.admin,
    pki: pki.directory,
  });
  return { record };
};

/**
 * Start the downloads that need no registry while the cluster is created: the API
 * image and the copy tool. A failure surfaces when the build phase awaits the pull;
 * aborting `signal` stops the downloads.
 */
export const startReleasePull = (
  context: InstallContext,
  signal: AbortSignal,
): Promise<string> | undefined => {
  const { released, run, dependencies } = context;
  if (!released || dependencies.imageTag !== undefined) {
    return undefined;
  }
  // Best effort: a failed tool pull is retried, and reported, by the first copy.
  const tool = run(['docker', 'pull', '--quiet', pushToolImage], { signal }).catch(() => undefined);
  const pulled = Promise.all([pullApiImage(run, released.api, signal), tool]).then(([tag]) => tag);
  pulled.catch(() => undefined);
  return pulled;
};

const pullReleaseImages = async (
  { run, step }: InstallContext,
  released: NonNullable<InstallContext['released']>,
  { tag, sealRuntime, prefetched }: BuildRequest,
) => {
  let resolved = tag;
  if (resolved === undefined) {
    step('Pull: malm-api…');
    resolved = await (prefetched ?? pullApiImage(run, released.api));
  }
  const images = await pullControllerImages({ run, images: released, network, sealRuntime, step });
  return { tag: resolved, images };
};

const buildLocalImages = async (
  { run, source, log }: InstallContext,
  { tag, sealRuntime }: BuildRequest,
) => {
  // The runtime bundle script builds its tool image, four agent images and one reviewer per agent kind.
  const step = trackBuild((tag === undefined ? 1 : 0) + (sealRuntime ? 8 : 0) + 3, log);
  let resolved = tag;
  if (resolved === undefined) {
    await step('malm-api', 1, () => buildApiImage(run, source));
    resolved = await imageContentTag(run);
  }
  const images = await buildAndPushControllerImages({ run, source, network, sealRuntime, step });
  return { tag: resolved, images };
};

/** Build or pull what is missing, then record the tag and digests once everything is published. */
export const publishImages = async (
  context: InstallContext,
  state: {
    record: K3dServerState;
    sealRuntime: boolean;
    prefetched?: Promise<string> | undefined;
  },
): Promise<{ tag: string; record: K3dServerState }> => {
  const { record, sealRuntime, prefetched } = state;
  const tag = context.dependencies.imageTag;
  if (
    tag !== undefined &&
    !(sealRuntime && record.controller_images?.runtime_catalog_sha256 === undefined)
  ) {
    return { tag, record };
  }
  context.progress('build');
  const request = { tag, sealRuntime, prefetched };
  const built = context.released
    ? await pullReleaseImages(context, context.released, request)
    : await buildLocalImages(context, request);
  // Persist only after the catalog and all images are published.
  const published = { ...record, image_tag: built.tag, controller_images: built.images };
  await writeServerState(published);
  return { tag: built.tag, record: published };
};

/** A release's runtime images download in a detached process on every install. */
export const startRuntimeDownload = async (
  { startRuntimeDownload: start = startRuntimeImageDownload }: InstallDependencies,
  record: K3dServerState,
) => {
  if (record.controller_images?.runtime_images) {
    await start();
  }
};
