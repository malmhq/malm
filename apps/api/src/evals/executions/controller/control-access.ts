import type { Stats } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { ExecutionControllerConfig } from './config.schema.ts';

/** Stable failures distinguish one startup refusal from another. */
export class ControllerAccessError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(`${code}: ${message}`);
    this.code = code;
  }
}

export type ControllerFileIdentity = Pick<Stats, 'dev' | 'gid' | 'ino' | 'mode' | 'uid'>;
export type ControllerFileSystem = {
  stat: (path: string) => Promise<ControllerFileIdentity>;
  realpath: (path: string) => Promise<string>;
  readFile: (path: string) => Promise<Buffer>;
};
const controllerFileSystem: ControllerFileSystem = {
  stat: (path) => stat(path),
  realpath: (path) => realpath(path),
  readFile: (path) => readFile(path),
};

/** Rehearsal and a local install keep their relaxed trust; production must use the private database CA. */
export const assertControllerDatabaseCa = async (
  config: ExecutionControllerConfig,
  files: Pick<ControllerFileSystem, 'stat' | 'realpath'> = controllerFileSystem,
) => {
  if (config.CONTROLLER_REHEARSAL === '1' || config.CONTROLLER_LOCAL_INSTALL === '1') {
    return;
  }
  const path = config.CONTROLLER_DATABASE_CA_PATH;
  const refuseSystemBundle = (candidate: string) => {
    if (
      basename(candidate) === 'ca-certificates.crt' ||
      candidate === '/etc/ssl/certs' ||
      candidate.startsWith('/etc/ssl/certs/') ||
      candidate === '/etc/pki' ||
      candidate.startsWith('/etc/pki/')
    ) {
      throw new ControllerAccessError(
        'CONTROLLER_DATABASE_CA_SYSTEM_BUNDLE',
        `CONTROLLER_DATABASE_CA_PATH must name the private database CA, not the system trust bundle at ${candidate}.`,
      );
    }
  };
  refuseSystemBundle(path);
  const unavailable = () => {
    throw new ControllerAccessError(
      'CONTROLLER_DATABASE_CA_UNAVAILABLE',
      `CONTROLLER_DATABASE_CA_PATH is missing at ${path}; mount the database CA.`,
    );
  };
  // A mounted file may link into the system bundle; judge where it really points.
  const real = await files.realpath(path).catch(unavailable);
  refuseSystemBundle(real);
  const ca = await files.stat(real).catch(unavailable);
  if (ca.uid !== 0 || (ca.mode & 0o022) !== 0) {
    throw new ControllerAccessError(
      'CONTROLLER_DATABASE_CA_PERMISSIONS',
      `The database CA at ${path} must be root-owned and not writable by group or others.`,
    );
  }
};
