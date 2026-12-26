import { glob, lstat, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import {
  envTemplateNames,
  excludedFromSnapshot,
  inputPathSchema,
  pluginDotNames,
} from '@malm/eval-contracts';
import { CliError } from '../../../errors.ts';
import { printable, realSecretFile, refusedSecrets, secretFile } from './files.ts';
import { gitStatusUnder } from './git.ts';

type FolderKind = 'Plugin' | 'Input';

/** Something a folder or glob held and left out, with the reason the file list shows. */
export type Skipped = { path: string; reason: string };
type Found = {
  kind: FolderKind;
  git: ReturnType<typeof gitStatusUnder>;
  files: string[];
  skipped: Skipped[];
  refused: string[];
};
const nothingFound = (kind: FolderKind, root: string): Found => ({
  kind,
  git: gitStatusUnder(root),
  files: [],
  skipped: [],
  refused: [],
});

/** Hidden names that are plainly safe to upload where no ignore rules say what is private. */
const safeHiddenNames = new Set([
  '.gitignore',
  '.gitattributes',
  '.github',
  '.editorconfig',
  '.dockerignore',
  '.nvmrc',
  '.python-version',
]);

const credentialStores = new Set(['.npmrc', '.yarnrc.yml', '.pypirc', '.netrc', '.ssh', '.aws']);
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

/** A plugin keeps only its own hidden files; a sample folder outside Git keeps the safe ones. */
const hiddenReason = (name: string, kind: FolderKind, inGit: boolean) => {
  if (!name.startsWith('.') || pluginDotNames.has(name)) {
    return null;
  }
  if (kind === 'Plugin') {
    return 'hidden, and not part of a plugin';
  }
  return inGit || safeHiddenNames.has(name) ? null : 'hidden, outside a Git repository';
};

type Entry = { path: string; name: string; isDirectory: boolean };

/** Git ignores the path. It lists no empty folder, which is nothing left out. */
const ignored = async (root: string, entry: Entry, git: string) =>
  git === 'ignored' && !(entry.isDirectory && !(await readdir(join(root, entry.path))).length);

/** What the name alone decides about an entry Git does not ignore. */
const nameVerdict = (entry: Entry, kind: FolderKind, inGit: boolean) => {
  const { path, name, isDirectory } = entry;
  if (kind === 'Input' && envTemplateNames.has(name)) {
    return null;
  }
  // Checked before skipping: .env and key files are also names a snapshot leaves out.
  if (kind === 'Input' && !isDirectory && realSecretFile(path)) {
    return 'refused';
  }
  return excludedReason(name) ?? hiddenReason(name, kind, inGit);
};

/** Why the walk leaves this entry out, null when it uploads, or 'refused' for a secret file. */
const verdict = async (root: string, entry: Entry, found: Found) => {
  const own = ownReasons.get(entry.name);
  if (own) {
    return own;
  }
  // A plugin needs its built files, such as dist/, which most repositories ignore.
  const git = found.kind === 'Plugin' ? 'outside' : await found.git(entry.path);
  if (await ignored(root, entry, git)) {
    return 'ignored by Git';
  }
  return nameVerdict(entry, found.kind, git !== 'outside');
};

/** Whether a walk passes over this path: skipped with a reason, or refused as a secret file. */
const passedOver = async (root: string, path: string, found: Found) => {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const isDirectory = (await lstat(join(root, path))).isDirectory();
  const reason = await verdict(root, { path, name, isDirectory }, found);
  if (reason === 'refused') {
    found.refused.push(path);
  } else if (reason) {
    found.skipped.push({ path: printable(isDirectory ? `${path}/` : path), reason });
  }
  return reason !== null;
};

/** Checks from the top down, since a folder above the file may be the thing left out. */
const passedOverAt = async (root: string, path: string, found: Found) => {
  const parts = path.split('/');
  let passed = false;
  for (let depth = 1; !passed && depth <= parts.length; depth += 1) {
    passed = await passedOver(root, parts.slice(0, depth).join('/'), found);
  }
  return passed;
};

/** Why a preparation folder under `root` would not upload this file, or null if it would. */
export const uploadRefusal = async (root: string, path: string) => {
  const found = nothingFound('Input', root);
  await passedOverAt(root, path, found);
  if (found.refused.length) {
    throw refusedSecrets(found.refused);
  }
  return found.skipped[0]?.reason ?? null;
};

/** For an error about nothing to upload: what was left out, and why. */
const leftOut = (skipped: Skipped[]) =>
  skipped.length
    ? ` Left out: ${skipped
        .slice(0, 5)
        .map((item) => `${item.path} (${item.reason})`)
        .join(', ')}.`
    : '';

/** Plugin file names: a letter or digit first, then letters, digits, ".", "_" and "-". */
const pluginName = /^(?:[A-Za-z0-9][A-Za-z0-9._-]*|[A-Za-z0-9][A-Za-z0-9._+-]*\.(?:tgz|whl))$/u;
const pluginPath = (path: string) =>
  path.split('/').every((part) => pluginName.test(part) || pluginDotNames.has(part));

/** Refuse a walked file whose name setup cannot upload, naming the file. */
const uploadablePath = (path: string, kind: FolderKind) => {
  const instead = kind === 'Plugin' ? ', or load the plugin from a git-repository source,' : '';
  const plugin = kind === 'Plugin';
  if (!inputPathSchema.safeParse(path).success || (plugin && !pluginPath(path))) {
    const rule = plugin
      ? 'Each path segment must start with a letter or digit and use only letters, digits, ".", "_" and "-".'
      : 'A name cannot hold a double quote, a backslash, or a control or text-direction character, pass 240 characters or be reserved.';
    throw new CliError({
      code: 'INPUT_PATH_INVALID',
      message: `${kind} file ${printable(path)} has a name setup cannot upload. ${rule}`,
      hint: `Rename the file or directory${instead} then repeat setup.`,
    });
  }
  if (kind === 'Plugin' && secretFile(path)) {
    throw new CliError({
      code: 'INPUT_FORBIDDEN',
      message: `${kind} file ${printable(path)} has a credential-like name (auth, login, token, secret, cookie, credential or a key file), and setup never uploads those.`,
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
      message: `${kind} folder ${printable(path)} must be a real directory inside the configuration directory, without links.`,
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
  const found = nothingFound(kind, root);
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
          message: `${kind} file ${printable(child)} is a link, which setup does not follow.`,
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
      message: `${kind} folder ${printable(path)} holds no file setup can upload.${leftOut(found.skipped)}`,
      hint: 'Add a file to the folder or remove it from the configuration, then repeat setup.',
    });
  }
  return { files: found.files, skipped: found.skipped };
};

const globFiles = async (directory: string, pattern: string) => {
  const found = nothingFound('Input', await realpath(directory));
  for await (const match of glob(pattern, { cwd: directory })) {
    const parts = match.split(sep);
    const path = parts.join('/');
    if ((await lstat(join(directory, path))).isDirectory()) {
      continue;
    }
    if (!(await passedOverAt(directory, path, found))) {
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
      message: `Input pattern ${printable(entry)} matches no file.${leftOut(matches.skipped)}`,
      hint: 'Write the pattern relative to eval.json, then repeat setup.',
    });
  }
  return matches;
};
