import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type RuntimeBounds = {
  memory_max: string;
  swap_max: string;
  pids_max: string;
  cpu_max: string;
};

/**
 * A controller-local child shares the controller container's cgroup, so its bounds are
 * recorded best-effort; Docker has no child cgroup to prove.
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
 * Docker resolves bind mounts on its own host, so a local reviewer's scratch sits beside the
 * runtime tree mounted at the same path on both sides, not in /tmp.
 */
export const localReviewScratch = (directory: string) => join(dirname(directory), 'review-scratch');
