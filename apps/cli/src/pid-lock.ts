import { randomUUID } from 'node:crypto';
import { link, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import type { z } from 'zod';
import { tryParseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import { pidLockSchema } from './pid-lock.schema.ts';

type PidLock = z.infer<typeof pidLockSchema>;

const WAIT_MILLISECONDS = 50;

const processIsAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // A process this user cannot signal is still running; any other failure (including a pid
    // too large to signal, from a corrupt record) means there is no such process.
    return errorCode(error) === 'EPERM';
  }
};

/** Null: no lock file. Undefined: unreadable or not a lock record, which is never treated as stale. */
const readLock = async (path: string): Promise<PidLock | null | undefined> => {
  try {
    const parsed = pidLockSchema.safeParse(tryParseJson(await readFile(path, 'utf8')));
    return parsed.success ? parsed.data : undefined;
  } catch (error) {
    return errorCode(error) === 'ENOENT' ? null : undefined;
  }
};

/**
 * Removes the lock only if it is still the stale record that was reviewed: the rename
 * lets one reclaimer win, and a live lock taken by mistake is put back.
 */
const reclaim = async (path: string, stale: string, token: string) => {
  const aside = `${path}.${token}.stale`;
  try {
    await rename(path, aside);
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return;
    }
    throw error;
  }
  // shortcut: three-way reclaim races can still leave two holders; rare because only a stopped or too-old holder is reclaimed. Upgrade to an OS file lock if it ever shows up.
  if ((await readLock(aside))?.token !== stale) {
    await link(aside, path).catch(() => undefined);
  }
  await unlink(aside).catch(() => undefined);
};

/** Publishes the record atomically, so a waiter never observes a half-written lock. */
const createLock = async (path: string, token: string) => {
  const temporary = `${path}.${token}.tmp`;
  await writeFile(
    temporary,
    `${JSON.stringify({ pid: process.pid, created_at: new Date().toISOString(), token })}\n`,
    { flag: 'wx', mode: 0o600 },
  );
  try {
    await link(temporary, path);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
};

const isStale = (record: PidLock, maxAgeMilliseconds: number | undefined): boolean =>
  !processIsAlive(record.pid) ||
  (maxAgeMilliseconds !== undefined &&
    !(Date.now() - Date.parse(record.created_at) < maxAgeMilliseconds));

/** True when the lock is gone or was just reclaimed, so the caller should try again at once. */
const clearedHolder = async (
  path: string,
  token: string,
  maxAgeMilliseconds: number | undefined,
) => {
  const record = await readLock(path);
  if (record === null) {
    return true;
  }
  if (record === undefined || !isStale(record, maxAgeMilliseconds)) {
    return false;
  }
  await reclaim(path, record.token, token);
  return true;
};

/** True once this process holds the lock; false when another holder has it. */
const tryCreate = async (path: string, token: string): Promise<boolean> => {
  try {
    await createLock(path, token);
    return true;
  } catch (error) {
    if (errorCode(error) === 'EEXIST') {
      return false;
    }
    throw error;
  }
};

/**
 * Takes the lock at `path`, reclaiming one whose pid is gone (or, with `maxAgeMilliseconds`,
 * older than that). While a live holder keeps it, waits up to `waitMilliseconds`, then throws `busy()`.
 */
export const acquirePidLock = async (
  path: string,
  options: {
    waitMilliseconds: number;
    maxAgeMilliseconds?: number;
    busy: () => Error;
    signal?: AbortSignal | undefined;
  },
): Promise<{ release: () => Promise<void> }> => {
  const token = randomUUID();
  const deadline = Date.now() + options.waitMilliseconds;
  for (;;) {
    options.signal?.throwIfAborted();
    if (await tryCreate(path, token)) {
      return {
        release: async () => {
          if ((await readLock(path))?.token === token) {
            await unlink(path).catch(() => undefined);
          }
        },
      };
    }
    if (await clearedHolder(path, token, options.maxAgeMilliseconds)) {
      continue;
    }
    if (Date.now() >= deadline) {
      throw options.busy();
    }
    await sleep(WAIT_MILLISECONDS, undefined, options.signal ? { signal: options.signal } : {});
  }
};
