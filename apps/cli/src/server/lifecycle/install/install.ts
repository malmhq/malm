import type { z } from 'zod';
import type { serverUpOptionsSchema, K3dServerState } from '../../server.schema.ts';
import { writeServerApiKey } from '../../api-key-file.ts';
import { passwordNotShown, savedKeyState } from '../../sign-in.ts';
import { withServerMutationLock, writeServerState } from '../../state.ts';
import { createAdmin, generateAdminPassword, resumeOrganization } from '../admin.ts';
import { installChart } from '../chart.ts';
import { serverCluster, serverOrigin } from '../names.ts';
import { clearFailedInstallMigration } from './bootstrap.ts';
import type { InstallContext, InstallDependencies } from './context.ts';
import { preflight } from './preflight.ts';
import {
  provisionCluster,
  publishImages,
  startReleasePull,
  startRuntimeDownload,
} from './provision.ts';
import { importImage, planBootstrap, prepareSecrets } from './release.ts';

export const serverUp = (
  ...args: Parameters<typeof installServer>
): ReturnType<typeof installServer> => withServerMutationLock(() => installServer(...args));

const installBootstrap = async (
  context: InstallContext,
  state: { record: K3dServerState; tag: string },
  options: { replaceBootstrap: boolean },
) => {
  const { run, source, port } = context;
  if (options.replaceBootstrap) {
    await clearFailedInstallMigration(run, context.target);
  }
  await installChart(run, {
    source,
    port,
    tag: state.tag,
    ...(options.replaceBootstrap ? { phase: 'replace' } : {}),
  });
};

const installRelease = async (
  context: InstallContext,
  state: { record: K3dServerState; tag: string },
) => {
  const plan = await planBootstrap(context);
  const record = await prepareSecrets(context, state.record);
  await installBootstrap(context, { ...state, record }, plan);
  return { record };
};

/**
 * The admin and its one printed password, or nothing when the admin already has a
 * sign-in. The organization API key the CLI signs in with is saved before the
 * install is marked ready, so an interrupted run saves a fresh one on the retry.
 */
const createFirstAdmin = async (context: InstallContext) => {
  const { admin: identity, target, run, existing, port } = context;
  // A finished install keeps a key the server still accepts; its password is never shown again.
  const saved =
    existing?.status === 'ready' && existing.admin ? await savedKeyState(port) : 'refused';
  if (saved === 'accepted') {
    return { admin: null, next: [] };
  }
  const password = generateAdminPassword();
  const created = await createAdmin(run, target, { identity, password });
  // The new key is saved first, so a rerun after a failed resume still finds the organization suspended.
  await writeServerApiKey(created.apiKey);
  if (saved === 'inactive') {
    await resumeOrganization(run, target, created.organization.id);
  }
  return created.passwordSet
    ? { admin: { email: identity.email, password }, next: [] }
    : { admin: null, next: passwordNotShown };
};

const finishInstall = async (context: InstallContext, installed: { record: K3dServerState }) => {
  const { target, port } = context;
  const { record } = installed;
  context.progress('admin');
  const first = await createFirstAdmin(context);
  context.progress('profile');
  await writeServerState({ ...record, status: 'ready' });
  return {
    cluster: serverCluster,
    runtime: 'k3d' as const,
    context: target.context,
    origin: serverOrigin(port),
    port,
    profile: 'local' as const,
    admin: first.admin,
    warnings: record.trial_apparmor_warning ? [record.trial_apparmor_warning] : [],
    next: first.next,
  };
};

/** The caller holds the local server mutation lock, including during reset. */
export const installServer = async (
  raw: z.input<typeof serverUpOptionsSchema>,
  dependencies: InstallDependencies = {},
) => {
  const context = await preflight(raw, dependencies);
  // A release's API image downloads while the cluster is created.
  const pull = new AbortController();
  const prefetched = startReleasePull(context, pull.signal);
  const { record } = await provisionCluster(context).catch((error: unknown) => {
    pull.abort();
    throw error;
  });
  const published = await publishImages(context, {
    record,
    sealRuntime: false,
    prefetched,
  });
  await startRuntimeDownload(context.dependencies, published.record);
  await importImage(context, published.tag);
  return finishInstall(context, await installRelease(context, published));
};
