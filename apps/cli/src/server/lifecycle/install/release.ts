import { apiImageRepository } from '../../images.ts';
import type { K3dServerState } from '../../server.schema.ts';
import { importApiImage } from '../docker-images.ts';
import { prepareSecretKeys } from '../secrets/secret-keys.ts';
import { prepareRegistrySecrets } from '../secrets/registry.ts';
import { localBootstrapRelease, missingBootstrapPrerequisites } from './bootstrap.ts';
import type { InstallContext } from './context.ts';

type Release = Awaited<ReturnType<typeof localBootstrapRelease>>;

export type BootstrapPlan = { replaceBootstrap: boolean };

export const importImage = async (context: InstallContext, tag: string) => {
  context.progress('import');
  await importApiImage(context.run, {
    image: `${apiImageRepository}:${tag}`,
    socket: context.socket,
    // Only a pulled release image has a digest reference; a build or an explicit tag is local.
    pulled: context.dependencies.imageTag === undefined ? context.released?.api : undefined,
    delayMs: context.dependencies.importRetryDelayMs,
  });
  context.progress('install');
};

// Helm treats a failed release as an upgrade. Its migration hook needs resources
// that a partial install may have failed to create.
const needsReplace = async ({ run, target }: InstallContext, release: Release) =>
  release?.status === 'failed' && (await missingBootstrapPrerequisites(run, target));

export const planBootstrap = async (context: InstallContext): Promise<BootstrapPlan> => {
  const release = context.clusterExists
    ? await localBootstrapRelease(context.run, context.target, false)
    : undefined;
  return { replaceBootstrap: await needsReplace(context, release) };
};

/** The chart mounts these Secrets, so they exist before the install. */
export const prepareSecrets = async (
  context: InstallContext,
  record: K3dServerState,
): Promise<K3dServerState> => {
  const { run, target } = context;
  // The k3d namespace is removed with the cluster, so it is never recorded.
  const prepared = await prepareRegistrySecrets({
    run,
    target,
    record,
    namespaceCreated: false,
  });
  // The chart mounts this Secret into the API and the report publisher, so it
  // exists before the install. The namespace is there by now: the registry
  // Secrets were applied into it.
  await prepareSecretKeys(run, target);
  return prepared;
};
