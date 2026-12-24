import { glob, stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

import { cliErrors } from '../errors.ts';

/** Installed packages ship their own files, which are not the user's to check or rewrite. */
const isDependency = (path: string) => path.split(sep).includes('node_modules');

const matches = async (pattern: string, cwd = process.cwd()) => {
  const files: string[] = [];
  for await (const file of glob(pattern, { cwd, exclude: isDependency })) {
    files.push(file);
  }
  return files.filter((file) => !isDependency(file)).sort();
};

/** The files one `malm format` argument names: a file, the eval.json files in a folder, or a glob. */
export const evalFiles = async (input: string): Promise<string[]> => {
  const path = resolve(input);
  const found = await stat(path).catch(() => null);
  if (found?.isDirectory()) {
    const files = await matches('**/eval.json', path);
    if (files.length === 0) {
      throw cliErrors.invalidArguments(`${input} contains no eval.json file.`);
    }
    return files.map((file) => join(path, file));
  }
  if (found || !/[*?[{]/u.test(input)) {
    return [path];
  }
  const expanded = await matches(input);
  if (expanded.length === 0) {
    throw cliErrors.invalidArguments(`${input} matches no file.`);
  }
  return (await Promise.all(expanded.map((match) => evalFiles(match)))).flat();
};
