import { glob, lstat, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import {
  envTemplateNames,
  excludedFromSnapshot,
  inputPathSchema,
  pluginDotNames,
} from '@malm/eval-contracts';
import { CliError } from '../../../errors.ts';
import { realSecretFile, secretFile } from './files.ts';

/** Names a folder or glob never uploads: what snapshots exclude and other hidden files. */
const skippedName = (name: string) =>
  excludedFromSnapshot(name) || (name.startsWith('.') && !pluginDotNames.has(name));

type FolderKind = 'Plugin' | 'Input';

const refuseSecret = (path: string) =>
  new CliError({
    code: 'INPUT_FORBIDDEN',
    message: `Input file ${path} is a secret file (.env, a private key or a credentials file), and setup never uploads those.`,
    hint: 'Move or remove the file, then repeat setup.',
  });

/** Whether a folder walk passes over this name; a secret file in an input folder is refused. */
const passedOver = async (root: string, path: string, kind: FolderKind) => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  // Checked before skipping: .env and key files are also names a snapshot leaves out.
  if (kind === 'Input' && realSecretFile(name) && !(await lstat(join(root, path))).isDirectory()) {
    throw refuseSecret(path);
  }
  // Env templates are hidden names that a sample project needs.
  return skippedName(name) && !(kind === 'Input' && envTemplateNames.has(name));
};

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
  if (kind === 'Plugin' && secretFile(path)) {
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
      const child = `${relative}/${name}`;
      if (await passedOver(root, child, kind)) {
        continue;
      }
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

const globFiles = async (directory: string, pattern: string) => {
  const matches: string[] = [];
  for await (const match of glob(pattern, { cwd: directory })) {
    const parts = match.split(sep);
    const path = parts.join('/');
    if (
      !parts.slice(0, -1).some(skippedName) &&
      !(await lstat(join(directory, path))).isDirectory() &&
      !(await passedOver(directory, path, 'Input'))
    ) {
      matches.push(path);
    }
  }
  return matches;
};

/** The files a folder or glob entry names, or null for a single file. */
export const expandInput = async (directory: string, entry: string) => {
  if (!/[*?[{]/u.test(entry)) {
    const info = await lstat(join(directory, entry)).catch(() => null);
    // A missing or odd entry counts as a single file: opening it reports the reason.
    return info?.isDirectory() ? folderInputs(directory, entry, 'Input') : null;
  }
  const matches = await globFiles(directory, entry);
  if (!matches.length) {
    throw new CliError({
      code: 'INPUT_PATH_INVALID',
      message: `Input pattern ${entry} matches no file.`,
      hint: 'Write the pattern relative to eval.json, then repeat setup.',
    });
  }
  return matches.sort();
};
