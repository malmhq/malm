import { execFile } from 'node:child_process';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { CliError } from '../errors.ts';
import { writeFileAtomic } from '../files.ts';
import { parseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';
import { composeServerStateSchema, type ServerState } from './server.schema.ts';

/** Same CLI state root as the credential profile index; no second store. */
export const malmHome = (): string => resolve(process.env['MALM_HOME'] ?? join(homedir(), '.malm'));

/**
 * Hold a process-scoped write lock from the first state read through the last
 * write. The lock file lives beside the server directory so down can remove
 * the server files without allowing another process to bypass a live lock.
 */
export const withServerMutationLock = async <T>(action: () => Promise<T>): Promise<T> => {
  const root = malmHome();
  await mkdir(root, { recursive: true, mode: 0o700 });
  const lock = await openLock(join(root, 'server.lock'));
  try {
    if (!lock.acquire()) {
      throw new CliError({
        code: 'SERVER_MUTATION_BUSY',
        message: 'Another local server command is already running.',
        hint: 'Wait for it to finish, then retry.',
      });
    }
    return await action();
  } finally {
    lock.close();
  }
};

/**
 * Load node:sqlite. Node prints an ExperimentalWarning from the default 'warning'
 * listeners when it loads; hold them back until that warning has been emitted.
 */
export const loadSqlite = async (): Promise<{ DatabaseSync: typeof DatabaseSync }> => {
  const listeners = process.listeners('warning');
  process.removeAllListeners('warning');
  try {
    const sqlite = await import('node:sqlite');
    await new Promise((resolve) => setImmediate(resolve));
    return sqlite;
  } finally {
    for (const listener of listeners) {
      process.on('warning', listener);
    }
  }
};

/**
 * A SQLite write transaction used as a process lock: the operating system
 * releases it when the holding process exits, even when it is killed.
 */
export const openLock = async (path: string) => {
  const { DatabaseSync } = await loadSqlite();
  const lock = new DatabaseSync(path);
  return {
    /** False when another process holds the lock. */
    acquire: (): boolean => {
      try {
        lock.exec('BEGIN IMMEDIATE');
        return true;
      } catch (error) {
        // SQLite returns primary result code 5 for a competing write transaction.
        if (
          errorCode(error) === 'ERR_SQLITE_ERROR' &&
          typeof error === 'object' &&
          error !== null &&
          'errcode' in error &&
          error.errcode === 5
        ) {
          return false;
        }
        throw error;
      }
    },
    close: (): void => {
      lock.close();
    },
  };
};

export const serverDirectory = (): string => join(malmHome(), 'server');
export const serverStatePath = (): string => join(serverDirectory(), 'state.json');

/** True when a file exists; used before mounting a user file or running an installed script. */
export const pathIsFile = async (path: string): Promise<boolean> =>
  stat(path)
    .then((entry) => entry.isFile())
    .catch(() => false);

/** Read the CLI's own server record; a missing record means nothing to own. */
export const readServerState = async (): Promise<ServerState | undefined> => {
  let contents: string;
  try {
    contents = await readFile(serverStatePath(), 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
  try {
    return composeServerStateSchema.parse(parseJson(contents));
  } catch {
    throw new CliError({
      code: 'SERVER_STATE_INVALID',
      message: 'The local server record is unreadable.',
      hint: `Inspect ${serverStatePath()}. If no local server is running, remove the file and the rest of ${serverDirectory()}, then run malm server up.`,
    });
  }
};

/** When `server up` last wrote the record, as a time to compare with a login's; undefined with no record. */
export const serverStateChangedAt = async (): Promise<number | undefined> =>
  stat(serverStatePath()).then(
    (entry) => entry.mtimeMs,
    () => undefined,
  );

export const writeServerState = async (state: ServerState): Promise<void> =>
  writeFileAtomic(serverStatePath(), `${JSON.stringify(state, null, 2)}\n`);

/** Remove only the CLI-owned server directory. */
export const removeServerFiles = async (): Promise<void> => {
  // Sealed capture directories are read-only; removing their entries needs write access first.
  await new Promise<void>((done) => {
    execFile('chmod', ['-R', 'u+w', serverDirectory()], () => {
      done();
    });
  });
  await rm(serverDirectory(), { recursive: true, force: true });
};
