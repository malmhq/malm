import { EvaluationError } from '../execution/errors.ts';
import { storageErrors } from './errors.ts';
import { open, readFile, unlink } from 'node:fs/promises';
import { v4 as randomUUID } from 'uuid';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import { executionLockOwnerSchema } from './execution-storage.schema.ts';
import { lockFile } from '../execution/admission/lock-file.ts';
import { errorCode } from '@malm/os-compat';

/** Hold exclusive access through execution and report publication. */
export const lockEvalExecution = async (
  directory: string,
  recoverStopped = false,
): Promise<() => Promise<void>> => {
  const path = join(directory, 'execution.lock');
  if (recoverStopped) {
    const releaseRecovery = await lockFile(join(directory, 'recovery'));
    try {
      const owner = await inspectExecutionOwner(directory);
      if (owner !== 'stopped') {
        throw new EvaluationError(storageErrors.lockRecoveryUnconfirmed());
      }
      await unlink(path);
      return await lockEvalExecution(directory);
    } finally {
      await releaseRecovery();
    }
  }
  const file = await open(path, 'wx', 0o600).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'EEXIST') {
      throw new EvaluationError(storageErrors.executionActive(path));
    }
    throw error;
  });
  try {
    await file.writeFile(
      JSON.stringify({
        version: 1,
        pid: process.pid,
        owner_id: randomUUID(),
        created_at: new Date().toISOString(),
      }),
    );
  } catch (error) {
    await file.close();
    await unlink(path);
    throw error;
  }
  await file.close();
  return async () => {
    await unlink(path);
  };
};

/** Liveness is diagnostic only. Never steal a lock or assume orphaned containers have stopped. */
export const inspectExecutionOwner = async (
  directory: string,
): Promise<'live' | 'stopped' | 'unknown'> =>
  inspectProcessOwner(join(directory, 'execution.lock'));

export const inspectProcessOwner = async (
  path: string,
): Promise<'live' | 'stopped' | 'unknown'> => {
  try {
    const owner = executionLockOwnerSchema.parse(parseJson(await readFile(path, 'utf8')));
    try {
      process.kill(owner.pid, 0);
      return 'live';
    } catch (error) {
      return errorCode(error) === 'ESRCH' ? 'stopped' : 'unknown';
    }
  } catch {
    return 'unknown';
  }
};
