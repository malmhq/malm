import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import type { z } from 'zod';
import { withCredentialProfileLock } from '../credentials/lock.ts';
import { writeFileAtomic } from '../files.ts';
import { malmHome } from '../home.ts';
import { formatJson } from '../json.ts';
import { apiOrigin } from './client.ts';
import { rememberedServersSchema } from './account.schema.ts';

/** Where each profile of this MALM_HOME last signed in. */
const recordsPath = () => join(malmHome(), 'credentials/servers.json');

const readRecords = (): Promise<z.infer<typeof rememberedServersSchema>> =>
  readFile(recordsPath(), 'utf8')
    .then((text) => rememberedServersSchema.parse(parseJson(text)))
    .catch(() => ({}));

// One change at a time: logins for two profiles at once would otherwise drop one record.
const saveRecord = async (
  profile: string,
  record: { origin: string; chosen_at: string } | undefined,
) => {
  // Nothing to forget needs no lock, so a read-only folder can still sign in to the local server.
  if (record === undefined && (await readRecords())[profile] === undefined) {
    return;
  }
  await withCredentialProfileLock(recordsPath(), async () => {
    const { [profile]: previous, ...others } = await readRecords();
    if (record !== undefined || previous !== undefined) {
      await writeFileAtomic(
        recordsPath(),
        formatJson(record === undefined ? others : { ...others, [profile]: record }),
      );
    }
  });
};

/** Remember the server a successful login chose. */
export const rememberServer = (profile: string, origin: string) =>
  saveRecord(profile, { origin, chosen_at: new Date().toISOString() });

/** The server of this home's last successful login; an unreadable record is no choice. */
export const readRememberedServer = async (profile: string) => {
  const record = (await readRecords())[profile];
  if (record === undefined) {
    return undefined;
  }
  try {
    return { origin: apiOrigin(record.origin, true), chosenAt: Date.parse(record.chosen_at) };
  } catch {
    return undefined;
  }
};

/** Forget this home's server, but only when it is `origin`: another login's choice stays. */
export const forgetServer = async (profile: string, origin?: string): Promise<void> => {
  if (origin === undefined || (await readRememberedServer(profile))?.origin === origin) {
    await saveRecord(profile, undefined);
  }
};
