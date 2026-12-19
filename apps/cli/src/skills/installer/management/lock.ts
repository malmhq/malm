import { lstat, mkdir, readdir } from 'node:fs/promises';
import {
  containedPath,
  SkillInstallerError,
  manifestFilename,
  skillPathUnsafe,
} from '../manifest.ts';
import { acquirePidLock } from '../../../pid-lock.ts';

export interface MutationLock {
  staleEntries: string[];
  release(): Promise<void>;
}

function lockFilename(binary: string): string {
  return manifestFilename(binary).replace('-managed.json', '-install.lock');
}

export async function acquireMutationLock(root: string, binary: string): Promise<MutationLock> {
  await mkdir(root, { recursive: true });
  const rootInfo = await lstat(root);
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) {
    throw skillPathUnsafe(
      'Skill destination must be a regular directory',
      'Choose a destination that is not a symbolic link.',
    );
  }
  const path = containedPath(root, lockFilename(binary));
  const { release } = await acquirePidLock(path, {
    waitMilliseconds: 0,
    busy: () =>
      new SkillInstallerError(
        'SKILL_INSTALLATION_BUSY',
        'Another Skill installation is already running',
        'Wait for it to finish, then retry setup.',
      ),
  });

  const prefixes = [`.${binary}-stage-`, `.${binary}-backup-`];
  const staleEntries = (await readdir(root)).filter((name) =>
    prefixes.some((prefix) => name.startsWith(prefix)),
  );

  return { staleEntries, release };
}
