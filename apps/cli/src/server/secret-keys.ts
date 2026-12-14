import { randomBytes, randomUUID } from 'node:crypto';
import { parseJson } from '@malm/contracts';
import { secretKeyFileSchema, type SecretKeyFile } from './secret-keys.schema.ts';

/** A new key file: one 32-byte key under a fresh id, which the API accepts as active. */
export const createSecretKeyFile = (): SecretKeyFile => {
  const active = randomUUID();
  return { active, keys: { [active]: randomBytes(32).toString('hex') } };
};

/** Read a key file the local server already holds; anything the API would reject is undefined. */
export const parseSecretKeyFile = (text: string): SecretKeyFile | undefined => {
  try {
    const parsed = secretKeyFileSchema.safeParse(parseJson(text));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
};
