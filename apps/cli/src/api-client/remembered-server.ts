import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';
import type { z } from 'zod';
import { writeFileAtomic } from '../files.ts';
import { malmHome } from '../home.ts';
import { formatJson } from '../json.ts';
import { profileNames, unlistProfile } from '../credentials/profile-index.ts';
import { apiOrigin } from './client.ts';
import { rememberedServerSchema, rememberedServersSchema } from './account.schema.ts';

/**
 * Where each profile of this MALM_HOME last signed in. It stays in the home: the credential
 * store is shared by every home, so a server another home wrote there must never be followed.
 */
const recordsPath = () => join(malmHome(), 'credentials/servers.json');

const readRecords = (): Promise<z.infer<typeof rememberedServersSchema>> =>
  readFile(recordsPath(), 'utf8')
    .then((text) => rememberedServersSchema.parse(parseJson(text)))
    .catch(() => ({}));

/** A login made before the home kept this record left it in the credential store. */
const storedEntry = (profile: string) => `server:${profile}`;

const saveRecord = async (
  profile: string,
  record: { origin: string; chosen_at: string } | undefined,
) => {
  const { [profile]: previous, ...others } = await readRecords();
  if (record !== undefined || previous !== undefined) {
    await writeFileAtomic(
      recordsPath(),
      formatJson(record === undefined ? others : { ...others, [profile]: record }),
    );
  }
  // Unlisted, the stored entry is never read for this home again.
  await unlistProfile(storedEntry(profile));
};

/** Remember the server a successful login chose. */
export const rememberServer = (profile: string, origin: string) =>
  saveRecord(profile, { origin, chosen_at: new Date().toISOString() });

/** Copy the stored entry into this home, once, so upgrading signs nobody out. */
const adoptStoredRecord = async (profile: string) => {
  if (!(await profileNames()).includes(storedEntry(profile))) {
    return undefined;
  }
  const { readCredentialProfile } = await import('../credentials/credentials.ts');
  const stored = await readCredentialProfile(storedEntry(profile));
  if (stored.status !== 'available' || typeof stored.value !== 'string') {
    return undefined;
  }
  try {
    const record = rememberedServerSchema.parse(parseJson(stored.value));
    await saveRecord(profile, record);
    return record;
  } catch {
    return undefined;
  }
};

/** The server of this home's last successful login; an unreadable record is no choice. */
export const readRememberedServer = async (profile: string) => {
  const record = (await readRecords())[profile] ?? (await adoptStoredRecord(profile));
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
