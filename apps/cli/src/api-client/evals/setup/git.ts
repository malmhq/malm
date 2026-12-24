import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { errorCode } from '@malm/os-compat';
import { CliError } from '../../../errors.ts';
import { gitFailureSchema } from './setup.schema.ts';

const execute = promisify(execFile);

const exists = (path: string) =>
  lstat(path).then(
    () => true,
    () => false,
  );

const insideRepository = async (directory: string): Promise<boolean> =>
  (await exists(join(directory, '.git'))) ||
  (dirname(directory) !== directory && (await insideRepository(dirname(directory))));

/** Null when there is simply no work tree; any other failure stops setup. */
const noWorkTree = async (error: unknown, directory: string) => {
  const stderr = gitFailureSchema.safeParse(error).data?.stderr ?? '';
  const noGit = errorCode(error) === 'ENOENT' && !(await insideRepository(directory));
  if (noGit || stderr.includes('not a git repository')) {
    return null;
  }
  // Uploading without the ignore rules could send an ignored secret.
  throw new CliError({
    code: 'INPUT_INVALID',
    message: `Git could not list the files to upload. ${stderr.trim()}`.trim(),
    hint: 'Make git ls-files work in the folder, then repeat setup.',
  });
};

/** Each listed path and the folders that lead to it. */
const withFolders = (listing: string) => {
  const kept = new Set<string>();
  for (const entry of listing.normalize('NFC').split('\0').filter(Boolean)) {
    const parts = entry.replace(/\/$/u, '').split('/');
    for (const index of parts.keys()) {
      kept.add(parts.slice(0, index + 1).join('/'));
    }
  }
  return kept;
};

/** What Git would commit or could add under `directory`, or null outside a work tree. */
const listKept = async (directory: string) => {
  // A caller's GIT_DIR would point Git at another repository.
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
  );
  try {
    const { stdout } = await execute(
      'git',
      // core.fsmonitor in a downloaded repository's config would run a command.
      [
        '-c',
        'core.fsmonitor=false',
        '-C',
        directory,
        'ls-files',
        '-z',
        '-co',
        '--exclude-standard',
      ],
      { env: { ...environment, LC_ALL: 'C' }, maxBuffer: 256 * 1024 ** 2 },
    );
    return withFolders(stdout);
  } catch (error) {
    return noWorkTree(error, directory);
  }
};

/** Whether Git keeps a path under `root`, ignores it, or has no say outside a work tree. */
export const gitStatusUnder = (root: string) => {
  const listings = new Map<string, ReturnType<typeof listKept>>();
  /** The nearest folder above the path that is its own repository, else `root`. */
  const baseOf = async (parts: string[]): Promise<string> => {
    const base = parts.join('/');
    return !parts.length || (await exists(join(root, base, '.git')))
      ? base
      : baseOf(parts.slice(0, -1));
  };
  return async (path: string) => {
    const base = await baseOf(path.split('/').slice(0, -1));
    const listing = listings.get(base) ?? listKept(resolve(root, base));
    listings.set(base, listing);
    const kept = await listing;
    if (!kept) {
      return 'outside' as const;
    }
    const relative = base ? path.slice(base.length + 1) : path;
    return kept.has(relative.normalize('NFC')) ? ('kept' as const) : ('ignored' as const);
  };
};
