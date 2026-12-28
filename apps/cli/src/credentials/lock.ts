import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { malmHome } from '../home.ts';
import { CliError } from '../errors.ts';
import { acquirePidLock } from '../pid-lock.ts';

const WAIT_LIMIT_MILLISECONDS = 30_000;
/**
 * Well above a 30 s refresh, so an older lock outlived its holder even if its pid was reused.
 */
const STALE_AFTER_MILLISECONDS = 300_000;

/**
 * The folder the sign-in files live in, made private before anything is written there. A link is
 * refused: it would put the tokens wherever it points.
 */
export const privateCredentialsFolder = async (): Promise<string> => {
  const folder = join(malmHome(), 'credentials');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const info = await lstat(folder);
  if (info.isSymbolicLink()) {
    throw new CliError({
      code: 'CREDENTIAL_STORE_UNAVAILABLE',
      message: 'The sign-in folder is a symbolic link.',
      hint: `Delete the link '${folder}', then run malm login.`,
      details: { path: folder },
    });
  }
  if ((info.mode & 0o077) !== 0) {
    await chmod(folder, 0o700);
  }
  return folder;
};

/** One lock per saved profile. */
const lockPath = async (profile: string) =>
  join(
    await privateCredentialsFolder(),
    `${createHash('sha256').update(profile).digest('hex')}.refresh.lock`,
  );

const lockBusy = () =>
  new CliError({
    code: 'CREDENTIAL_BUSY',
    message: 'Another malm process is already updating this sign-in.',
    hint: 'Wait for it to finish, then retry the command. A lock left by a stopped process clears itself.',
  });

/**
 * Serialises one profile's credential update across CLI processes, so two of them
 * cannot spend the same refresh token. The waiter re-reads the profile after it
 * acquires the lock and uses the pair the holder saved.
 */
export const withCredentialProfileLock = async <T>(
  profile: string,
  action: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> => {
  const path = await lockPath(profile);
  const lock = await acquirePidLock(path, {
    waitMilliseconds: WAIT_LIMIT_MILLISECONDS,
    maxAgeMilliseconds: STALE_AFTER_MILLISECONDS,
    busy: lockBusy,
    signal,
  });
  try {
    return await action();
  } finally {
    await lock.release();
  }
};
