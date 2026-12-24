import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseJson } from '@malm/contracts';

import { writeFileAtomic } from '../files.ts';
import { formatJson } from '../json.ts';
import { malmHome } from '../home.ts';
import { profileIndexSchema } from './credentials.schema.ts';

const profileIndexPath = () => join(malmHome(), 'credentials/profiles.json');

/** The credential entries saved from this MALM_HOME; the store itself is shared by every home. */
export const profileNames = async (): Promise<string[]> => {
  return readFile(profileIndexPath(), 'utf8')
    .then(parseJson)
    .then((value) => profileIndexSchema.safeParse(value))
    .then((result) => (result.success ? result.data : []))
    .catch(() => []);
};

export const saveProfileNames = async (names: string[]): Promise<void> => {
  await writeFileAtomic(profileIndexPath(), formatJson([...new Set(names)].sort()));
};

export const unlistProfile = async (name: string): Promise<void> => {
  const names = await profileNames();
  if (names.includes(name)) {
    await saveProfileNames(names.filter((listed) => listed !== name));
  }
};
