import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { sha256 } from '@malm/contracts';
import { controllerComputeWorkspace } from '@malm/eval-contracts';

export type RuntimeBounds = {
  memory_max: string;
  swap_max: string;
  pids_max: string;
  cpu_max: string;
};

export const boundedRuntimeScope = async (compute = false) => {
  const group = (await readFile('/proc/self/cgroup', 'utf8')).trim().split('::')[1];
  if (!group) {
    throw new Error('Kubernetes runtime requires its bounded cgroup v2 scope.');
  }
  const cgroup = join('/sys/fs/cgroup', group);
  const bounds = {
    memory_max: (await readFile(join(cgroup, 'memory.max'), 'utf8')).trim(),
    swap_max: (await readFile(join(cgroup, 'memory.swap.max'), 'utf8')).trim(),
    pids_max: (await readFile(join(cgroup, 'pids.max'), 'utf8')).trim(),
    cpu_max: (await readFile(join(cgroup, 'cpu.max'), 'utf8')).trim(),
  };
  const [quota, period] = bounds.cpu_max.split(' ').map(Number);
  const validPids = compute
    ? bounds.pids_max === 'max' || /^[1-9][0-9]*$/u.test(bounds.pids_max)
    : bounds.pids_max === '192';
  if (
    bounds.memory_max !== '805306368' ||
    bounds.swap_max !== '0' ||
    !validPids ||
    !quota ||
    !period ||
    quota * 2 !== period
  ) {
    throw new Error('Kubernetes runtime child scope differs from its admitted profile.');
  }
  return { cgroup, bounds };
};

/**
 * A controller-local child runs inside the controller's own container, so its bounds are
 * the container's own cgroup limits. They are recorded best-effort, never asserted: the
 * Docker sandbox has no separate child cgroup to prove.
 */
export const localRuntimeScope = async () => {
  const read = async (name: string) =>
    (await readFile(join('/sys/fs/cgroup', name), 'utf8').catch(() => 'max')).trim();
  const bounds: RuntimeBounds = {
    memory_max: await read('memory.max'),
    swap_max: await read('memory.swap.max'),
    pids_max: await read('pids.max'),
    cpu_max: await read('cpu.max'),
  };
  return {
    bounds,
    memoryPeak: async () =>
      (await readFile('/sys/fs/cgroup/memory.peak', 'utf8').catch(() => '0')).trim(),
  };
};

/**
 * The Docker daemon resolves a bind mount on its own host, so a local reviewer's scratch
 * cannot live in the controller container's `/tmp`. It sits beside the runtime tree the
 * controller already mounts at the same absolute path on both sides.
 */
export const localReviewScratch = (directory: string) => join(dirname(directory), 'review-scratch');

export const computeGreeting = async (module: string) => {
  const podUid = process.env['MALM_RUNTIME_POD_UID'];
  if (!podUid || !/^[0-9a-f-]{36}$/u.test(podUid) || process.getuid?.() !== 2000) {
    throw new Error('Compute runtime requires its Kubernetes pod identity.');
  }
  const mounts = (await readFile('/proc/self/mountinfo', 'utf8')).split('\n');
  if (!mounts.some((mount) => mount.split(' ')[4] === controllerComputeWorkspace)) {
    throw new Error('Compute runtime requires its mounted workspace.');
  }
  const scope = await boundedRuntimeScope(true);
  const release = sha256(await readFile(new URL('../build-manifest.json', module)));
  process.stdout.write('ready ' + podUid + ' ' + release + '\n');
  return { ...scope, release };
};
