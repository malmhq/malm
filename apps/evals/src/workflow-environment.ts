import { EvaluationError } from './execution/errors.ts';
import { workflowErrors } from './workflow-errors.ts';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { errorCode } from '@malm/os-compat';

const readEnvironmentFile = async (path: string, directory: string): Promise<string> => {
  try {
    const metadata = await lstat(path);
    if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 1024 * 1024) {
      throw new EvaluationError(workflowErrors.environmentFileUnreadable(directory));
    }
    return await readFile(path, 'utf8');
  } catch (error) {
    if (error instanceof EvaluationError) {
      throw error;
    }
    if (errorCode(error) === 'ENOENT') {
      return '';
    }
    throw new EvaluationError(workflowErrors.environmentFileUnreadable(directory), {
      cause: error,
    });
  }
};

/** Read the selected workflow only. Values are parsed as data, never executed as shell code. */
export const readWorkflowEnvironment = async (
  directory: string,
  environment: NodeJS.ProcessEnv = process.env,
) => {
  const path = join(directory, '.env');
  const fileValues = parseEnv(await readEnvironmentFile(path, directory));
  return { path, fileValues, values: { ...fileValues, ...environment } };
};
