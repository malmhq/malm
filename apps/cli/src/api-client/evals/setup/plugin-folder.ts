import { glob, lstat, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { excludedFromSnapshot, inputPathSchema, pluginDotNames } from '@malm/eval-contracts';
import { CliError } from '../../../errors.ts';
import { secretFile } from './files.ts';

/** Names a folder or glob never uploads: what snapshots exclude and other hidden files. */
const skippedName = (name: string) =>
  excludedFromSnapshot(name) || (name.startsWith('.') && !pluginDotNames.has(name));

type FolderKind = 'Plugin' | 'Input';

/** Refuse a walked file whose name setup cannot upload, naming the file. */
const uploadablePath = (path: string, kind: FolderKind) => {
  const instead = kind === 'Plugin' ? ', or load the plugin from a git-repository source,' : '';
  if (!inputPathSchema.safeParse(path).success) {
    throw new CliError({
      code: 'INPUT_PATH_INVALID',
      message: `${kind} file ${path} has a name setup cannot upload. Each path segment must start with a letter or digit and use only letters, digits, ".", "_" and "-".`,
      hint: `Rename the file or directory${instead} then repeat setup.`,
    });
  }
  if (secretFile(path)) {
    throw new CliError({
      code: 'INPUT_FORBIDDEN',
      message: `${kind} file ${path} has a credential-like name (auth, login, token, secret, cookie, credential or a key file), and setup never uploads those.`,
      hint: `Rename or remove the file${instead} then repeat setup.`,
    });
  }
  return path;
};

/**
 * List the files of a folder as input paths. Links are refused so nothing
 * outside the folder is uploaded; every skipped name is left out.
 */
export const folderInputs = async (directory: string, path: string, kind: FolderKind) => {
  const root = await realpath(directory);
  const invalid = () =>
    new CliError({
      code: 'INPUT_PATH_INVALID',
      message: `${kind} folder ${path} must be a real directory inside the configuration directory, without links.`,
      hint:
        kind === 'Plugin'
          ? 'Set source.path to the plugin folder relative to eval.json, then repeat setup.'
          : 'Name a folder relative to eval.json, then repeat setup.',
    });
  if (!inputPathSchema.safeParse(path).success) {
    throw invalid();
  }
  let current = root;
  for (const segment of path.split('/')) {
    current = join(current, segment);
    const info = await lstat(current).catch(() => {
      throw invalid();
    });
    // lstat reports a link as a link, never as a directory.
    if (!info.isDirectory()) {
      throw invalid();
    }
  }
  const paths: string[] = [];
  const walk = async (relative: string): Promise<void> => {
    for (const name of (await readdir(join(root, relative))).sort()) {
      if (skippedName(name)) {
        continue;
      }
      const child = `${relative}/${name}`;
      const info = await lstat(join(root, child));
      if (info.isSymbolicLink()) {
        throw new CliError({
          code: 'INPUT_PATH_INVALID',
          message: `${kind} file ${child} is a link, which setup does not follow.`,
          hint: 'Replace the link with the real file or directory, then repeat setup.',
        });
      }
      if (info.isDirectory()) {
        await walk(child);
      } else {
        paths.push(uploadablePath(child, kind));
      }
    }
  };
  await walk(path);
  if (!paths.length) {
    throw new CliError({
      code: 'INPUT_PATH_INVALID',
      message: `${kind} folder ${path} holds no file setup can upload.`,
      hint: 'Add a file to the folder or remove it from the configuration, then repeat setup.',
    });
  }
  return paths;
};

/** One --input or inputs.json entry: a file, a folder or a glob. */
export const expandInput = async (directory: string, entry: string) => {
  if (!/[*?[{]/u.test(entry)) {
    const info = await lstat(join(directory, entry)).catch(() => null);
    // A missing or odd entry stays as it is: opening it reports the reason.
    return info?.isDirectory() ? folderInputs(directory, entry, 'Input') : [entry];
  }
  const matches: string[] = [];
  for await (const match of glob(entry, { cwd: directory })) {
    const path = match.split(sep).join('/');
    if (!path.split('/').some(skippedName) && !(await lstat(join(directory, path))).isDirectory()) {
      matches.push(path);
    }
  }
  if (!matches.length) {
    throw new CliError({
      code: 'INPUT_PATH_INVALID',
      message: `Input pattern ${entry} matches no file.`,
      hint: 'Write the pattern relative to eval.json, then repeat setup.',
    });
  }
  return matches.sort();
};
