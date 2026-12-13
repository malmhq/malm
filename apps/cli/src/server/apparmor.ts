import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { redactToolOutput, required, serverError } from './failures.ts';
import { k3sImage } from './images.ts';
import type { runProcess } from './process.ts';

const enabledPath = '/sys/module/apparmor/parameters/enabled';
const profilesPath = '/sys/kernel/security/apparmor/profiles';
const profile = 'malm-kubernetes-trial-v1';
const defaultProfile = 'cri-containerd.apparmor.d';
// Unconfined plus userns only, so it lists as (unconfined), not (enforce).
const builderProfile = 'malm-buildkit-userns-v1';
const profileDirectory = 'infra/kubernetes/trials';
const apparmorNodeImage = 'malm-local/k3s:apparmor';

const buildNodeImage = async (run: typeof runProcess, source: string) => {
  const image = apparmorNodeImage;
  const dockerfile = 'infra/kubernetes/trials/local-k3s-apparmor.Dockerfile';
  const input = await readFile(join(source, dockerfile), 'utf8').catch(() => undefined);
  if (!input) {
    throw serverError(
      'SOURCE_NOT_FOUND',
      `The Malm source checkout is missing ${dockerfile}.`,
      'Update the Malm repository and retry with --source <checkout>.',
    );
  }
  required(
    await run(['docker', 'build', '--build-arg', `K3S_IMAGE=${k3sImage}`, '--tag', image, '-'], {
      input,
    }),
    'IMAGE_BUILD_FAILED',
    'The local AppArmor-capable k3s node image could not be built.',
    'Check Docker and retry malm server up.',
  );
  return image;
};

/** Why a node cannot enforce the profiles, and what the user can do about it. */
type Unavailable = { reason: string; fix: string };

const kernelOff: Unavailable = {
  reason: 'the Docker host kernel has no AppArmor support',
  fix: 'Docker Desktop on macOS and Windows has no AppArmor, so there is nothing to change there. On Linux, use a kernel with AppArmor enabled (Ubuntu and Debian ship one), then run malm server up again.',
};
export const kernelDisabled: Unavailable = {
  reason: 'AppArmor is built into the Docker host kernel but turned off',
  fix: 'Turn AppArmor on in the host kernel (for example add apparmor=1 security=apparmor to its boot command line) and reboot, then run malm server up again.',
};

type ProcessResult = Awaited<ReturnType<typeof runProcess>>;

const missingEnabledErrors = new Set([
  `cat: can't open '${enabledPath}': No such file or directory`,
  `cat: ${enabledPath}: No such file or directory`,
]);

const enabledFileMissing = (enabled: ProcessResult): boolean =>
  enabled.code === 1 &&
  enabled.stdout.trim() === '' &&
  missingEnabledErrors.has(enabled.stderr.trim());

const profilesLoaded = async (run: typeof runProcess, node: string): Promise<boolean> => {
  const loaded = await run(['docker', 'exec', node, 'cat', profilesPath]);
  const profiles = new Set(loaded.stdout.split('\n'));
  if (
    loaded.code !== 0 ||
    !profiles.has(`${profile} (enforce)`) ||
    !profiles.has(`${defaultProfile} (enforce)`) ||
    !profiles.has(`${builderProfile} (unconfined)`)
  ) {
    return false;
  }
  const parser = await run(['docker', 'exec', node, '/sbin/apparmor_parser', '--version']);
  return parser.code === 0;
};

const inspectNode = async (
  run: typeof runProcess,
  node: string,
): Promise<'loaded' | 'enabled' | Unavailable> => {
  const enabled = await run(['docker', 'exec', node, 'cat', enabledPath]);
  const value = enabled.stdout.trim();
  if (enabledFileMissing(enabled)) {
    return kernelOff;
  }
  if (enabled.code === 0 && value === 'N') {
    return kernelDisabled;
  }
  if (enabled.code === 0 && value === 'Y') {
    return (await profilesLoaded(run, node)) ? 'loaded' : 'enabled';
  }
  return {
    reason: `Malm could not read the AppArmor status inside the cluster node ${node}`,
    fix: 'Check that Docker can run commands in the node containers (docker exec), then run malm server up again.',
  };
};

/**
 * Load the profiles into the host kernel. Docker mounts securityfs read-only even in the privileged
 * node, so the parser runs in a short-lived privileged container with securityfs bind-mounted
 * writable. `--replace` is idempotent. Returns why the kernel refused, if it did.
 */
const loadProfiles = async (
  run: typeof runProcess,
  source: string,
  names: readonly string[],
): Promise<Unavailable | undefined> => {
  // Rebuild (cached) because a cluster created by an older Malm keeps the tag's old parser,
  // which cannot parse the builder profile's AppArmor 4 userns rule.
  const image = await buildNodeImage(run, source);
  for (const name of names) {
    const path = join(source, profileDirectory, name);
    const input = await readFile(path, 'utf8').catch(() => undefined);
    if (!input) {
      throw serverError(
        'SOURCE_NOT_FOUND',
        `The Malm source checkout is missing ${profileDirectory}/${name}.`,
        'Update the Malm repository and retry with --source <checkout>.',
      );
    }
    const loaded = await run(
      [
        'docker',
        'run',
        '--rm',
        '-i',
        '--privileged',
        '--volume',
        '/sys/kernel/security:/sys/kernel/security',
        '--entrypoint',
        '/sbin/apparmor_parser',
        image,
        '--skip-cache',
        '--replace',
      ],
      { input },
    );
    if (loaded.code !== 0) {
      const stderr = redactToolOutput(loaded.stderr).split('\n').at(-1) ?? '';
      return {
        reason: `the Docker host kernel refused to load the ${name} profile${stderr ? ` (${stderr})` : ''}`,
        fix: 'Check that the host allows loading AppArmor profiles from a privileged container (for example read sudo dmesg | grep -i apparmor), then run malm server up again.',
      };
    }
  }
  return undefined;
};

/**
 * The parser in this image turns on containerd's AppArmor support, so every pod gets
 * containerd's default profile. containerd loads it only when it is missing, and it cannot
 * load it through the node's read-only securityfs, so Malm loads it before nodes start.
 */
export const buildApparmorNodeImage = async (run: typeof runProcess, source: string) => {
  const refused = await loadProfiles(run, source, [defaultProfile]);
  if (refused) {
    throw serverError(
      'CLUSTER_CREATE_FAILED',
      `Malm did not create the local cluster because its pods could not start: ${refused.reason}.`,
      refused.fix,
    );
  }
  return apparmorNodeImage;
};

/**
 * Profiles live in kernel memory, so a Docker VM or host restart drops them. Only a host that recorded
 * AppArmor is warned. One node is enough: every node shares the host kernel.
 */
export const missingProfilesWarning = async (
  run: typeof runProcess,
  node: string,
): Promise<string[]> =>
  (await inspectNode(run, node)) !== 'loaded'
    ? [
        'AppArmor profiles are not loaded on the Docker host, which a Docker VM or host restart causes, so trials and preparation will fail to start. Run malm server up to reload them.',
      ]
    : [];
