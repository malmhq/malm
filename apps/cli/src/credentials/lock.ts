import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { malmHome } from '../home.ts';
import { CliError } from '../errors.ts';
import { acquirePidLock } from '../pid-lock.ts';

const WAIT_LIMIT_MILLISECONDS = 30_000;
/**
 * Well above a 30 s refresh plus a slow keychain prompt; an older lock outlived its
 * holder even if its pid was reused.
 */
const STALE_AFTER_MILLISECONDS = 300_000;

/** One lock per saved profile, next to the profile index it protects. */
const lockPath = (profile: string) =>
  join(
    malmHome(),
    'credentials',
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
  const path = lockPath(profile);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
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
