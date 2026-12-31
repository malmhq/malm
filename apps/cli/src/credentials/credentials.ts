/**
 * The CLI's logins, one private file under MALM_HOME: `{ "<entry>": "<value>" }`. It holds tokens,
 * so it is written only for this user and never read when others can reach it.
 */
import { lstat, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { z } from 'zod';
import { parseJson } from '@malm/contracts';
import { errorCode } from '@malm/os-compat';

import { CliError, cliErrors } from '../errors.ts';
import { writeFileAtomic } from '../files.ts';
import { malmHome } from '../home.ts';
import { formatJson } from '../json.ts';
import { loginsSchema, type codingClientCredentialSchema } from './credentials.schema.ts';
import { privateCredentialsFolder, withCredentialProfileLock } from './lock.ts';

const loginsPath = () => join(malmHome(), 'credentials/logins.json');

const unusable = (path: string, message: string, hint: string) =>
  new CliError({ code: 'CREDENTIAL_STORE_UNAVAILABLE', message, hint, details: { path } });

/** The native error's code or name only; its message could carry secret data. */
const causeOf = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return 'UnknownError';
  }
  return errorCode(error) ?? error.name;
};

const readLogins = async (): Promise<z.infer<typeof loginsSchema>> => {
  const path = loginsPath();
  let text: string;
  try {
    const info = await lstat(path);
    if (info.isSymbolicLink()) {
      throw unusable(
        path,
        'The saved sign-in file is a symbolic link.',
        `Delete the link '${path}', then run malm login.`,
      );
    }
    // Windows has no permission bits to check.
    if (process.platform !== 'win32' && (info.mode & 0o077) !== 0) {
      throw unusable(
        path,
        'The saved sign-in file is readable by other users.',
        `Run chmod 600 '${path}', then retry.`,
      );
    }
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    if (errorCode(error) === 'ENOENT') {
      return {};
    }
    throw error;
  }
  try {
    return loginsSchema.parse(parseJson(text));
  } catch {
    throw unusable(
      path,
      'The saved sign-in file cannot be read.',
      `Delete '${path}', then run malm login.`,
    );
  }
};

/** One change at a time, so two commands cannot drop each other's entry. */
const changeLogins = async (
  change: (logins: z.infer<typeof loginsSchema>) => z.infer<typeof loginsSchema>,
): Promise<void> => {
  const path = loginsPath();
  try {
    await withCredentialProfileLock(path, async () => {
      const next = change(await readLogins());
      if (Object.keys(next).length === 0) {
        await rm(path, { force: true });
        return;
      }
      await writeFileAtomic(path, formatJson(next));
    });
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw cliErrors.credentialStoreUnavailable(path, causeOf(error));
  }
};

const assertName = (profile: string) => {
  if (!profile) {
    throw cliErrors.invalidArguments('Credential profile name is invalid.');
  }
};

/** Read one explicitly named profile. */
export const readCredentialProfile = async (profile: string): Promise<CodingClientCredential> => {
  assertName(profile);
  try {
    const value = (await readLogins())[profile];
    return value
      ? { status: 'available', source: 'credential_store', value }
      : { status: 'missing' };
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    return { status: 'unavailable', cause: causeOf(error) };
  }
};

/** Save one named profile only after a command has explicitly requested persistence. */
export const writeCredentialProfile = async (profile: string, value: string): Promise<void> => {
  assertName(profile);
  if (!value.trim()) {
    throw cliErrors.invalidArguments('Credential cannot be empty.');
  }
  await changeLogins((logins) => ({ ...logins, [profile]: value }));
};

/** Read the file and write beside it, so login fails before the browser step. */
export const assertCredentialStoreUsable = async (): Promise<void> => {
  const path = loginsPath();
  const probe = `${path}.probe`;
  try {
    await privateCredentialsFolder();
    await readLogins();
    await writeFileAtomic(probe, '');
    // Another command's probe has the same name and may have removed it first.
    await rm(probe, { force: true });
  } catch (error) {
    if (error instanceof CliError) {
      throw error;
    }
    throw cliErrors.credentialStoreUnavailable(path, causeOf(error));
  }
};

/** Remove one exact named profile without affecting any other account. */
export const removeCredentialProfile = async (profile: string): Promise<boolean> => {
  assertName(profile);
  let removed = false;
  await changeLogins((logins) => {
    const { [profile]: previous, ...others } = logins;
    removed = previous !== undefined;
    return others;
  });
  return removed;
};

export type CodingClientCredential = z.infer<typeof codingClientCredentialSchema>;
