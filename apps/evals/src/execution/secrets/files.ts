import { constants } from 'node:fs';
import { mkdir, open, unlink, realpath } from 'node:fs/promises';
import { dirname } from 'node:path';
import { secretFilesSchema, parseJson } from '@malm/contracts';
import { EvaluationError } from '../errors.ts';
import { executionFailures } from '../errors.catalogue.ts';

/** Runs inside the trial, never in a build context or product-server filesystem. */
export const materializeSecretFiles = async (input: unknown) => {
  const files = secretFilesSchema.parse(input);
  for (const [path, value] of Object.entries(files)) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    if ((await realpath(dirname(path))) !== dirname(path)) {
      throw new EvaluationError(executionFailures.credentialParentSymlink);
    }
    const file = await open(
      path,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      await file.writeFile(value);
    } finally {
      await file.close();
    }
  }
};
if (import.meta.main) {
  const path = process.argv[2];
  if (path !== '/tmp/malm-secret-input.json') {
    throw new EvaluationError(executionFailures.credentialInputNotPrivate);
  }
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 131072 || stat.mode & 0o077) {
      throw new EvaluationError(executionFailures.credentialInputInvalid);
    }
    await materializeSecretFiles(parseJson(await file.readFile('utf8')));
  } catch (error) {
    if (error instanceof EvaluationError) {
      throw error;
    }
    throw new EvaluationError(executionFailures.credentialFileSetupFailed);
  } finally {
    await file.close();
    await unlink(path);
  }
}
