import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type RuntimeBounds = {
  memory_max: string;
  swap_max: string;
  pids_max: string;
  cpu_max: string;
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
