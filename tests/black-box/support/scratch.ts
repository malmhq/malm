/** Temporary directories a flow creates, removed together when its stack is disposed. */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const created: string[] = [];

export const scratchDirectory = async (prefix: string) => {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  created.push(directory);
  return directory;
};

/** Best effort: a Linux server leaves root-owned state under its home that a user cannot remove. */
export const removeScratch = async () => {
  for (const directory of created.splice(0)) {
    await rm(directory, { recursive: true, force: true }).catch((error: unknown) => {
      console.warn(`Could not remove ${directory}: ${String(error)}`);
    });
  }
};
