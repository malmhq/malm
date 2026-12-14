import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { errorCode } from '@malm/os-compat';
import { writeFileAtomic } from '../files.ts';
import { pathIsFile, serverDirectory } from './state.ts';

/** The organization API key `up` saved for this CLI; the local server never uses the keychain. */
export const serverApiKeyPath = (): string => join(serverDirectory(), 'api-key');

/** Saved user-only (0600) by the atomic writer. */
export const writeServerApiKey = (key: string): Promise<void> =>
  writeFileAtomic(serverApiKeyPath(), `${key}\n`);

export const readServerApiKey = async (): Promise<string | undefined> =>
  readFile(serverApiKeyPath(), 'utf8').then(
    (contents) => contents.trim(),
    (error: unknown) => {
      if (errorCode(error) === 'ENOENT') {
        return undefined;
      }
      throw error;
    },
  );

/** Removes only the key file; true when there was one. */
export const removeServerApiKey = async (): Promise<boolean> => {
  const existed = await pathIsFile(serverApiKeyPath());
  await rm(serverApiKeyPath(), { force: true });
  return existed;
};

/** The generated admin password, kept user-only so a redirected log never holds it. `down` deletes it with the server folder. */
export const adminPasswordPath = (): string => join(serverDirectory(), 'admin-password');

export const writeAdminPassword = (password: string): Promise<void> =>
  writeFileAtomic(adminPasswordPath(), `${password}\n`);
