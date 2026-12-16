import { v4 as randomUUID } from 'uuid';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { automaticReviewStateSchema, type AutomaticReviewState } from '@malm/eval-contracts';

/** Publish complete coordinator states atomically; a partial write is never current. */
export const saveAutomaticReviewState = async (path: string, state: AutomaticReviewState) => {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.pending`;
  await writeFile(
    temporary,
    JSON.stringify(automaticReviewStateSchema.parse(state), null, 2) + '\n',
    { flag: 'wx', mode: 0o600 },
  );
  await rename(temporary, path);
};
