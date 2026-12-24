import { glob, lstat, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import {
  envTemplateNames,
  excludedFromSnapshot,
  inputPathSchema,
  pluginDotNames,
} from '@malm/eval-contracts';
import { CliError } from '../../../errors.ts';
import { realSecretFile, refusedSecrets, secretFile } from './files.ts';

type FolderKind = 'Plugin' | 'Input';

/** Something a folder or glob held and left out, with the reason the file list shows. */
export type Skipped = { path: string; reason: string };
type Found = { kind: FolderKind; files: string[]; skipped: Skipped[]; refused: string[] };
const nothingFound = (kind: FolderKind): Found => ({ kind, files: [], skipped: [], refused: [] });

const credentialStores = new Set(['.npmrc', '.pypirc', '.netrc', '.ssh', '.aws']);
const ownReasons = new Map([
  ['.git', 'Git data'],
  ['.malm', "Malm's own files"],
]);
const secretExtension = /^\.env|\.(?:pem|key|p12|pfx)$/iu;

/** Why a name snapshots exclude is left out, or null for any other name. */
const excludedReason = (name: string) => {
  if (credentialStores.has(name)) {
    return 'may hold credentials';
  }
  if (!excludedFromSnapshot(name)) {
    return null;
  }
  return secretExtension.test(name) ? 'secret file' : 'dependencies or build output';
};

/** Why a folder or glob leaves this name out, or null when it uploads. */
const skipReason = (name: string, kind: FolderKind) => {
  if (kind === 'Input' && envTemplateNames.has(name)) {
    return null;
  }
  const reason = ownReasons.get(name) ?? excludedReason(name);
  const hidden = kind === 'Plugin' && name.startsWith('.') && !pluginDotNames.has(name);
  return reason ?? (hidden ? 'hidden, and not part of a plugin' : null);
};

/** Whether a walk passes over this path: skipped with a reason, or refused as a secret file. */
const passedOver = async (root: string, path: string, found: Found) => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const isDirectory = (await lstat(join(root, path))).isDirectory();
  // Checked before skipping: .env and key files are also names a snapshot leaves out.
  if (found.kind === 'Input' && !isDirectory && realSecretFile(name)) {
    found.refused.push(path);
    return true;
  }
  const reason = skipReason(name, found.kind);
  if (reason) {
    found.skipped.push({ path: isDirectory ? `${path}/` : path, reason });
  }
  return reason !== null;
};

/** Refuse a walked file whose name setup cannot upload, naming the file. */
const uploadablePath = (path: string, kind: FolderKind) => {
  const instead = kind === 'Plugin' ? ', or load the plugin from a git-repository source,' : '';
  if (!inputPathSchema.safeParse(path).success) {
    throw new CliError({
      code: 'INPUT_PATH_INVALID',
      message: `${kind} file ${path} has a name setup cannot upload: a control character, a backslash, more than 240 characters or a reserved name.`,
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
 * outside the folder is uploaded; every name left out is reported with its reason.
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
  const found = nothingFound(kind);
  const walk = async (relative: string): Promise<void> => {
    for (const name of (await readdir(join(root, relative))).sort()) {
      const child = `${relative}/${name}`;
      if (await passedOver(root, child, found)) {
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
        found.files.push(uploadablePath(child, kind));
      }
    }
  };
  await walk(path);
  if (found.refused.length) {
    throw refusedSecrets(found.refused);
  }
  if (!found.files.length) {
    throw new CliError({
      code: 'INPUT_PATH_INVALID',
      message: `${kind} folder ${path} holds no file setup can upload.`,
      hint: 'Add a file to the folder or remove it from the configuration, then repeat setup.',
    });
  }
  return { files: found.files, skipped: found.skipped };
};

const globFiles = async (directory: string, pattern: string) => {
  const found = nothingFound('Input');
  for await (const match of glob(pattern, { cwd: directory })) {
    const parts = match.split(sep);
    const path = parts.join('/');
    if ((await lstat(join(directory, path))).isDirectory()) {
      continue;
    }
    const folder = parts.slice(0, -1).findIndex((part) => skipReason(part, 'Input') !== null);
    const left = folder === -1 ? path : parts.slice(0, folder + 1).join('/');
    if (!(await passedOver(directory, left, found))) {
      found.files.push(path);
    }
  }
  if (found.refused.length) {
    throw refusedSecrets(found.refused);
  }
  return { files: found.files.sort(), skipped: found.skipped };
};

const statEntry = (directory: string, entry: string) =>
  lstat(join(directory, entry)).catch(() => null);

/** The files a folder or glob entry names, or null for a single file. */
export const expandInput = async (directory: string, entry: string) => {
  // A name on disk is taken as written: app/[id] is a folder, not a pattern.
  const literal = await statEntry(directory, entry);
  if (literal) {
    return literal.isDirectory() ? folderInputs(directory, entry, 'Input') : null;
  }
  // "folder/**" means the whole folder, hidden files included, which a glob would not match.
  const folder = entry.replace(/\/\*\*(?:\/\*)?$/u, '');
  if (folder !== entry && (await statEntry(directory, folder))?.isDirectory()) {
    return folderInputs(directory, folder, 'Input');
  }
  // A missing entry counts as a single file: opening it reports the reason.
  if (!/[*?[{]/u.test(entry)) {
    return null;
  }
  const matches = await globFiles(directory, entry);
  if (!matches.files.length) {
    throw new CliError({
      code: 'INPUT_PATH_INVALID',
      message: `Input pattern ${entry} matches no file.`,
      hint: 'Write the pattern relative to eval.json, then repeat setup.',
    });
  }
  return matches;
};
